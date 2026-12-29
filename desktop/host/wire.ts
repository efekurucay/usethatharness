import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Duplex } from 'node:stream';

import type { About, Snapshot } from './session.ts';

/**
 * What a host and its clients say to each other. A host and a client of different numbers do not talk,
 * and a host from before an update keeps its terminals: so after a change of this, the app has to say that
 * those are in an old version, which it finds but cannot show.
 */
export const PROTOCOL = 1;

/**
 * Frames: four bytes of length, one of kind, and the content. Output is apart from the JSON, because it
 * is most of the traffic: the terminal (4 bytes), where in its output this begins (8), and the text.
 */
const [JSON_FRAME, OUTPUT_FRAME] = [0, 1];
const MOST_BYTES = 64 * 1024 * 1024;
/** From one who has not shown a key yet. */
export const MOST_BYTES_OF_A_STRANGER = 4096;

/** What of a project's view a terminal was opened for. */
export interface Row {
  view: string;
  rowId: string;
  run: string;
}

export type Request =
  | { ask: 'list' }
  | { ask: 'open'; file: string; args: string[]; cwd: string; env: Record<string, string>; cols: number; rows: number; project: string; name: string; row?: Row }
  | { ask: 'attach' | 'detach' | 'close' | 'seen' | 'focus'; id: number }
  | { ask: 'input'; id: number; text: string }
  | { ask: 'resize'; id: number; cols: number; rows: number }
  | { ask: 'read'; id: number; lines: number };

export type ToHost =
  | { hello: number; who: string; nonce: string; proof: string }
  | ({ n: number } & Request);

export type ToClient =
  | { hello: number; nonce: string }
  | { welcome: string }
  | { refused: string }
  | { n: number; answer: unknown }
  | { n: number; error: string }
  | { terminal: About }
  | { gone: number }
  | { snapshot: Snapshot; id: number }
  | { size: { cols: number; rows: number }; id: number }
  | { ended: number; id: number };

export interface Output {
  id: number;
  at: number;
  text: string;
}

export function frame(message: ToHost | ToClient): Buffer {
  return framed(JSON_FRAME, Buffer.from(JSON.stringify(message)));
}

export function outputFrame({ id, at, text }: Output): Buffer {
  const content = Buffer.allocUnsafe(12 + Buffer.byteLength(text));
  content.writeUInt32BE(id, 0);
  content.writeDoubleBE(at, 4);
  content.write(text, 12);
  return framed(OUTPUT_FRAME, content);
}

function framed(kind: number, content: Buffer): Buffer {
  const head = Buffer.allocUnsafe(5);
  head.writeUInt32BE(content.length, 0);
  head.writeUInt8(kind, 4);
  return Buffer.concat([head, content]);
}

/** Takes a stream apart into its messages. What cannot be one ends the connection: there is no finding the next. */
export function listen<M>(stream: Duplex, message: (message: M) => void, output: (output: Output) => void = () => stream.destroy(), most = (): number => Infinity): void {
  let parts: Buffer[] = [];
  let have = 0;
  let need = 5;
  let kind: number | undefined;
  stream.on('data', (part: Buffer) => {
    parts.push(part);
    have += part.length;
    while (have >= need && !stream.destroyed) {
      const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
      const taken = all.subarray(0, need);
      parts = [all.subarray(need)];
      have -= need;
      if (kind === undefined) {
        need = taken.readUInt32BE(0);
        kind = taken.readUInt8(4);
        if (need > Math.min(most(), MOST_BYTES) || kind > OUTPUT_FRAME || (kind === OUTPUT_FRAME && need < 12)) stream.destroy();
        continue;
      }
      const was = kind;
      kind = undefined;
      need = 5;
      if (was === OUTPUT_FRAME) {
        output({ id: taken.readUInt32BE(0), at: taken.readDoubleBE(4), text: taken.toString('utf8', 12) });
        continue;
      }
      let read: unknown;
      try {
        read = JSON.parse(taken.toString());
      } catch {
        // Undefined: no message, as is all that is no object.
      }
      if (typeof read !== 'object' || read === null) {
        stream.destroy();
        return;
      }
      message(read as M);
    }
  });
}

/** The person's window. Any other name is the number of the terminal a client runs in. */
export const PERSON = 'person';

export const nonce = (): string => randomBytes(24).toString('hex');

/** Shows that a side knows the key without saying it: a stranger's pipe under the host's name learns nothing. */
export const proof = (key: string, side: 'host' | 'client', hostNonce: string, clientNonce: string): string =>
  createHmac('sha256', key).update(`${side} ${PROTOCOL} ${hostNonce} ${clientNonce}`).digest('hex');

export function proves(given: unknown, expected: string): boolean {
  const [a, b] = [Buffer.from(String(given)), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
