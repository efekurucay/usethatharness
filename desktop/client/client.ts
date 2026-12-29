import { connect, type Socket } from 'node:net';

import type { About, Snapshot } from '../host/session.ts';
import { frame, listen, nonce, proof, proves, PROTOCOL, type Output, type Request, type ToClient } from '../host/wire.ts';

/** What draws a terminal. The one in a window, and in tests one without. */
export interface Screen {
  /** After all that was written before. */
  resize(cols: number, rows: number): void;
  write(text: string, done?: () => void): void;
}

export interface View {
  screen: Screen;
  ended?(code: number): void;
}

export interface Where {
  address: string;
  who: string;
  key: string;
}

export interface Events {
  terminal?(about: About): void;
  gone?(id: number): void;
  connected?(connected: boolean): void;
}

interface Shown {
  view: View;
  /** Where the next output has to begin; null until the picture has arrived. */
  at: number | null;
  /** The picture is on the screen, so what is typed meets what is seen. */
  ready: boolean;
}

/** A host refused: another try would end the same. */
export class Refused extends Error {}

/** Something took the connection and said nothing. */
export class Silent extends Error {}

const TIME_TO_ANSWER = 2000;

/** A connection to a host, made again when it is lost, with the same terminals on the same screens. */
export class Client {
  readonly #where: () => Promise<Where>;
  readonly #events: Events;
  readonly #asked = new Map<number, { resolve: (answer: never) => void; reject: (error: Error) => void }>();
  readonly #shown = new Map<number, Shown>();
  #socket: Socket | undefined;
  #n = 0;
  #closed = false;

  /** Where the host is, or how to find or start it, which is then asked again when the connection is lost. */
  constructor(where: Where | (() => Promise<Where>), events: Events = {}) {
    this.#where = typeof where === 'function' ? where : () => Promise.resolve(where);
    this.#events = events;
  }

  async connect(): Promise<void> {
    const { address, key, who } = await this.#where();
    return new Promise((resolve, reject) => {
      const socket = connect(address);
      const mine = nonce();
      let theirs = '';
      let failure: Error = new Error('the host closed the connection');
      let welcome = false;
      const refuse = (why: string): void => {
        failure = new Refused(why);
        socket.destroy();
      };
      const late = setTimeout(() => {
        failure = new Silent('the host does not answer');
        socket.destroy();
      }, TIME_TO_ANSWER);
      socket.on('error', (error) => { failure = error; });
      socket.on('close', () => {
        clearTimeout(late);
        if (!welcome) return reject(failure);
        this.#lost();
      });
      listen<ToClient>(socket, (message) => {
        if (welcome) return this.#take(message);
        if ('hello' in message) {
          if (message.hello !== PROTOCOL) return refuse(`the host speaks version ${message.hello}, not ${PROTOCOL}`);
          theirs = message.nonce;
          socket.write(frame({ hello: PROTOCOL, who, nonce: mine, proof: proof(key, 'client', theirs, mine) }));
        } else if ('refused' in message) refuse(message.refused);
        else if (!('welcome' in message) || !proves(message.welcome, proof(key, 'host', theirs, mine))) refuse('this is not the host it says it is');
        else {
          welcome = true;
          clearTimeout(late);
          this.#socket = socket;
          this.#events.connected?.(true);
          for (const id of this.#shown.keys()) this.#attachAgain(id);
          resolve();
        }
      }, (output) => this.#output(output));
    });
  }

  #lost(): void {
    this.#socket = undefined;
    for (const { reject } of this.#asked.values()) reject(new Error('the connection to the host was lost'));
    this.#asked.clear();
    for (const shown of this.#shown.values()) Object.assign(shown, { at: null, ready: false });
    if (this.#closed) return;
    this.#events.connected?.(false);
    void this.#again();
  }

  async #again(): Promise<void> {
    for (let wait = 50; !this.#closed; wait = Math.min(wait * 2, 2000)) {
      try {
        return await this.connect();
      } catch (error) {
        if (error instanceof Refused) return;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  #take(message: ToClient): void {
    if ('n' in message) {
      const asked = this.#asked.get(message.n);
      this.#asked.delete(message.n);
      if ('error' in message) asked?.reject(new Error(message.error));
      else asked?.resolve(message.answer as never);
    } else if ('terminal' in message) this.#events.terminal?.(message.terminal);
    else if ('gone' in message) {
      this.#shown.delete(message.gone);
      this.#events.gone?.(message.gone);
    } else if ('snapshot' in message) this.#picture(message.id, message.snapshot);
    else if ('size' in message) {
      this.#shown.get(message.id)?.view.screen.resize(message.size.cols, message.size.rows);
    }
    else if ('ended' in message) this.#shown.get(message.id)?.view.ended?.(message.ended);
  }

  #picture(id: number, { at, cols, rows, screen }: Snapshot): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    shown.at = at;
    shown.ready = false;
    shown.view.screen.write('\x1bc');
    shown.view.screen.resize(cols, rows);
    shown.view.screen.write(screen, () => { shown.ready = this.#shown.get(id) === shown && shown.at !== null; });
  }

  #output({ id, at, text }: Output): void {
    const shown = this.#shown.get(id);
    if (!shown || shown.at === null) return;
    if (at !== shown.at) {
      // Something is missing between. It is asked for whole, rather than shown wrong.
      shown.at = null;
      this.#attachAgain(id);
      return;
    }
    shown.at += text.length;
    shown.view.screen.write(text);
  }

  ask<T = null>(request: Request): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.#socket) return reject(new Error('not connected to the host'));
      const n = ++this.#n;
      this.#asked.set(n, { resolve, reject });
      this.#socket.write(frame({ n, ...request }));
    });
  }

  #attach(id: number): Promise<null> {
    return this.ask({ ask: 'attach', id });
  }

  /** One that is not there any more, also because this is another host, is gone for whoever shows it. */
  #attachAgain(id: number): void {
    const socket = this.#socket;
    this.#attach(id).catch(() => {
      if (this.#socket === socket && this.#shown.delete(id)) this.#events.gone?.(id);
    });
  }

  show(id: number, view: View): Promise<null> {
    this.#shown.set(id, { view, at: null, ready: false });
    return this.#attach(id);
  }

  hide(id: number): Promise<null> {
    this.#shown.delete(id);
    return this.ask({ ask: 'detach', id });
  }

  /** Whether typing is taken: not into a terminal whose picture is not there yet. */
  ready(id: number): boolean {
    return this.#shown.get(id)?.ready ?? false;
  }

  type(id: number, text: string): Promise<null> {
    return this.ready(id) ? this.ask({ ask: 'input', id, text }) : Promise.reject(new Error('the terminal is not shown yet'));
  }

  /** The connection itself, for tests that cut it or stop reading from it. */
  get socketForTests(): Socket | undefined {
    return this.#socket;
  }

  close(): void {
    this.#closed = true;
    this.#socket?.destroy();
  }
}
