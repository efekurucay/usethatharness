import headless from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client, type Events, type View } from '../client/client.ts';
import { Host, type HostOptions } from '../host/server.ts';
import { LINES, resize } from '../host/screen.js';
import { PERSON } from '../host/wire.ts';

export const folder = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'uth-app-')));
process.on('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }));

/** A program of a test, in a file: what is given on a command line would be a test of quoting. */
export function script(name: string, text: string): string[] {
  const file = path.join(folder, `${name}.cjs`);
  writeFileSync(file, text);
  return [file];
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function until<T>(what: () => T | Promise<T>, why: string, most = 10_000): Promise<NonNullable<T>> {
  const end = performance.now() + most;
  for (;;) {
    const value = await what();
    if (value) return value;
    if (performance.now() > end) throw new Error(`waited ${most} ms for ${why}`);
    await sleep(10);
  }
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A screen as a window would have it, drawn from what its client gets. */
export class Drawn implements View {
  readonly terminal = new headless.Terminal({ cols: 10, rows: 5, ...LINES });
  readonly screen = {
    write: (text: string, done?: () => void): void => this.terminal.write(text, done),
    resize: (cols: number, rows: number): void => this.terminal.write('', () => resize(this.terminal, cols, rows)),
  };
  readonly #serializer = new SerializeAddon();
  code: number | undefined;

  constructor() {
    this.terminal.loadAddon(this.#serializer as unknown as headless.ITerminalAddon);
    this.terminal.loadAddon(new Unicode11Addon() as unknown as headless.ITerminalAddon);
    this.terminal.unicode.activeVersion = '11';
  }

  ended(code: number): void {
    this.code = code;
  }

  async picture(): Promise<string> {
    await new Promise<void>((resolve) => this.terminal.write('', resolve));
    return `${this.terminal.cols}x${this.terminal.rows}\n${this.#serializer.serialize()}`;
  }

  async text(): Promise<string> {
    await new Promise<void>((resolve) => this.terminal.write('', resolve));
    const { active } = this.terminal.buffer;
    return Array.from({ length: active.length }, (_, i) => active.getLine(i)!.translateToString(true)).join('\n').trimEnd();
  }
}

export const addressOf = (name: string): string => (process.platform === 'win32' ? `\\\\.\\pipe\\uth-test-${process.pid}-${name}` : path.join(folder, `${name}.sock`));

export interface Running {
  host: Host;
  address: string;
  key: string;
  client(events?: Events, who?: string, itsKey?: string): Promise<Client>;
}

let hosts = 0;
export async function running(options: Partial<HostOptions> = {}): Promise<Running & AsyncDisposable> {
  const address = addressOf(String(++hosts));
  const key = randomBytes(32).toString('hex');
  const host = new Host({ address, key, ...options });
  await host.listen();
  const clients: Client[] = [];
  return {
    host, address, key,
    async client(events, who = PERSON, itsKey = key) {
      const client = new Client({ address, who, key: itsKey }, events);
      await client.connect();
      clients.push(client);
      return client;
    },
    async [Symbol.asyncDispose]() {
      for (const client of clients) client.close();
      host.close();
      await sleep(50);
    },
  };
}

export const environment = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !/^(CLAUDE|NODE_)/.test(entry[0])));

let count = 0;
export async function open(client: Client, args: string[], more: { project?: string; name?: string; cols?: number; rows?: number; file?: string } = {}): Promise<number> {
  const { project = 'none', name = `terminal-${++count}`, cols = 100, rows = 30, file = process.execPath } = more;
  const env = { ...environment, CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONFIG_DIR: folder, ORCA_PANE: '1' };
  return (await client.ask<{ id: number }>({ ask: 'open', file, args, cwd: folder, env, cols, rows, project, name })).id;
}

export const read = (client: Client, id: number, lines = 200): Promise<string> => client.ask<string>({ ask: 'read', id, lines });
