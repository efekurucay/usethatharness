import { randomBytes, randomInt } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';

import { Session, type Viewer } from './session.ts';
import { frame, listen, MOST_BYTES_OF_A_STRANGER, nonce, outputFrame, PERSON, proof, proves, PROTOCOL, type Request, type ToClient, type ToHost } from './wire.ts';

/** Bytes a client may be behind before its output is dropped. It then gets the whole picture again, once it has read. */
const MOST_BEHIND = 4 * 1024 * 1024;
const TIME_TO_SAY_HELLO = 5000;

const COLLECT_AFTER = 1000;

/** A program started from an agent's session is not part of that session. */
const OF_A_SESSION = /^(?!CLAUDE_CONFIG_DIR$)(CLAUDE|ORCA|AI_AGENT)/i;

export interface HostOptions {
  /** A named pipe on Windows, elsewhere the path of a socket. */
  address: string;
  key: string;
  /** Called when nobody is connected and no terminal is left, for as long as this. */
  idle?: { after: number; then: () => void };
}

interface Client {
  who: string;
  /** Of the terminal it runs in. */
  project: string | null;
  send(message: ToClient): void;
  end(): void;
  /** What to do when it has read all that was sent. */
  drained: (() => void)[];
  viewers: Map<number, Viewer>;
}

/** What a terminal's own client may ask: agents read what their project's terminals show, and only the person types. */
const FOR_TERMINALS = new Set<Request['ask']>(['list', 'read']);

const size = (value: unknown): number => {
  if (!Number.isInteger(value) || (value as number) < 2 || (value as number) > 1000) throw new Error(`${String(value)} is not a size of a terminal`);
  return value as number;
};

/** A mistake over one terminal, in its parser for instance, must not end the others. For the process of a host. */
export function keepGoing(log: (error: unknown) => void): void {
  process.on('uncaughtException', log);
  process.on('unhandledRejection', log);
}

export class Host {
  readonly #options: HostOptions;
  readonly #sessions = new Map<number, Session>();
  readonly #clients = new Set<Client>();
  /** The client that sets a terminal's size: the one last typed in or looked at. */
  readonly #owners = new Map<number, Client>();
  readonly #server: Server;
  /** Also of those who have not said who they are yet: a host must not end while it greets one. */
  #sockets = 0;
  #idle: NodeJS.Timeout | undefined;
  #collect: NodeJS.Timeout | undefined;

  constructor(options: HostOptions) {
    this.#options = options;
    this.#server = createServer((socket) => this.#greet(socket));
  }

  /** Fails when another host has the address. */
  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(this.#options.address, () => {
        this.#rest();
        resolve();
      });
    });
  }

  /** Ends every terminal. */
  close(): void {
    clearTimeout(this.#idle);
    clearTimeout(this.#collect);
    this.#server.close();
    for (const session of this.#sessions.values()) session.close();
  }

  #rest(): void {
    clearTimeout(this.#idle);
    const { idle } = this.#options;
    if (idle && this.#sockets === 0 && this.#sessions.size === 0) this.#idle = setTimeout(idle.then, idle.after);
  }

  #greet(socket: Socket): void {
    const { key } = this.#options;
    const mine = nonce();
    this.#sockets++;
    this.#rest();
    const send = (message: ToClient): void => { if (!socket.destroyed) socket.write(frame(message)); };
    const refuse = (why: string): void => { socket.end(frame({ refused: why })); };
    const late = setTimeout(() => socket.destroy(), TIME_TO_SAY_HELLO);
    let client: Client | undefined;

    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(late);
      if (client) this.#leave(client);
      this.#sockets--;
      this.#rest();
    });
    listen<ToHost>(socket, (message) => {
      if (client) {
        if ('n' in message) this.#answer(client, socket, message);
        return;
      }
      if (!('hello' in message)) return refuse('say hello first');
      if (message.hello !== PROTOCOL) return refuse(`this host speaks version ${PROTOCOL}, not ${message.hello}`);
      const session = this.#sessions.get(Number(message.who));
      const who = message.who === PERSON ? PERSON : String(session?.id);
      const theirs = who === PERSON ? key : session?.key;
      if (theirs === undefined) return refuse('that terminal is gone');
      if (!proves(message.proof, proof(theirs, 'client', mine, message.nonce))) return refuse('the key is not right');
      clearTimeout(late);
      client = { who, project: session?.project ?? null, send, end: () => socket.destroy(), drained: [], viewers: new Map() };
      this.#clients.add(client);
      send({ welcome: proof(theirs, 'host', mine, message.nonce) });
    }, undefined, () => (client ? Infinity : MOST_BYTES_OF_A_STRANGER));
    send({ hello: PROTOCOL, nonce: mine });
  }

  #leave(client: Client): void {
    this.#clients.delete(client);
    for (const [id, viewer] of client.viewers) this.#sessions.get(id)?.detach(viewer);
    for (const [id, owner] of this.#owners) if (owner === client) this.#owners.delete(id);
  }

  #sees(client: Client, session: Session): boolean {
    return client.who === PERSON || String(session.id) === client.who || (session.project === client.project);
  }

  #announce(session: Session): void {
    // A terminal can speak before it is listed, or after it is gone.
    if (this.#sessions.get(session.id) !== session) return;
    for (const client of this.#clients) if (this.#sees(client, session)) client.send({ terminal: session.about });
  }

  #answer(client: Client, socket: Socket, { n, ...request }: { n: number } & Request): void {
    Promise.resolve()
      .then(() => this.#do(client, socket, request as Request))
      .then((answer) => client.send({ n, answer: answer ?? null }), (error: Error) => client.send({ n, error: error.message }));
  }

  #do(client: Client, socket: Socket, request: Request): unknown {
    if (client.who !== PERSON && !FOR_TERMINALS.has(request.ask)) throw new Error('only the person can do that');
    if (request.ask === 'list') return [...this.#sessions.values()].filter((one) => this.#sees(client, one)).map((one) => one.about);
    if (request.ask === 'open') return this.#open(request);

    const session = this.#sessions.get(request.id);
    if (!session || !this.#sees(client, session)) throw new Error(`there is no terminal ${request.id}`);
    switch (request.ask) {
      case 'read':
        return session.text(Math.min(Math.max(1, Number(request.lines) || 1), 5000));
      case 'attach':
        return this.#attach(client, socket, session);
      case 'detach': {
        const viewer = client.viewers.get(session.id);
        if (viewer) session.detach(viewer);
        client.viewers.delete(session.id);
        return;
      }
      case 'input':
        this.#owners.set(session.id, client);
        return session.input(String(request.text));
      case 'focus':
        this.#owners.set(session.id, client);
        return;
      case 'resize': {
        const owner = this.#owners.get(session.id);
        if (owner && owner !== client) return;
        return session.resize(size(request.cols), size(request.rows));
      }
      case 'seen':
        return session.seen();
      case 'close':
        return this.#close(session);
      default:
        throw new Error('this host does not know that');
    }
  }

  #open({ file, args, cwd, env, cols, rows, project, name, row }: Request & { ask: 'open' }): { id: number } {
    const same = [...this.#sessions.values()].find((one) => one.project === project && one.name === name);
    if (same && same.about.code === null) throw new Error(`${name} is open already`);
    // Never one that was used before, by this host or one before it: who still knows an old terminal's number
    // and key must not find another there.
    let id: number;
    do id = randomInt(1, 2 ** 32); while (this.#sessions.has(id));
    const key = randomBytes(32).toString('hex');
    const session: Session = new Session(id, key, { project: String(project), name: String(name), row: row && { view: String(row.view), rowId: String(row.rowId), run: String(row.run) } }, {
      file, args, cwd, cols: size(cols), rows: size(rows),
      env: { ...Object.fromEntries(Object.entries(env).filter(([name]) => !OF_A_SESSION.test(name))), TERM: 'xterm-256color', COLORTERM: 'truecolor', UTH_HOST: this.#options.address, UTH_TERMINAL: String(id), UTH_TERMINAL_KEY: key },
    }, () => this.#announce(session));
    if (same) this.#close(same);
    this.#sessions.set(id, session);
    this.#rest();
    this.#announce(session);
    return { id };
  }

  #close(session: Session): void {
    this.#sessions.delete(session.id);
    this.#owners.delete(session.id);
    for (const client of this.#clients) {
      client.viewers.delete(session.id);
      if (this.#sees(client, session)) client.send({ gone: session.id });
      if (client.who === String(session.id)) client.end();
    }
    session.close();
    this.#rest();
    this.#collectLater(2);
  }

  /** Twice: what screens were kept in is only given back by the collection after the one that finds it unused. */
  #collectLater(times: number): void {
    clearTimeout(this.#collect);
    this.#collect = setTimeout(() => {
      globalThis.gc?.();
      if (times > 1) this.#collectLater(times - 1);
    }, COLLECT_AFTER);
  }

  #attach(client: Client, socket: Socket, session: Session): void {
    const { id } = session;
    const before = client.viewers.get(id);
    if (before) session.detach(before);
    let behind = false;
    const keeps = (): boolean => {
      if (behind) return false;
      if (socket.writableLength < MOST_BEHIND) return true;
      behind = true;
      session.detach(viewer);
      if (client.drained.length === 0) {
        socket.once('drain', () => { for (const then of client.drained.splice(0)) then(); });
      }
      client.drained.push(() => { if (client.viewers.get(id) === viewer && this.#sessions.get(id) === session) this.#attach(client, socket, session); });
      return false;
    };
    const viewer: Viewer = {
      snapshot: (snapshot) => client.send({ snapshot, id }),
      output: (text, at) => { if (keeps() && !socket.destroyed) socket.write(outputFrame({ id, at, text })); },
      size: (cols, rows) => { if (!behind) client.send({ size: { cols, rows }, id }); },
      ended: (code) => { if (!behind) client.send({ ended: code, id }); },
    };
    client.viewers.set(id, viewer);
    session.attach(viewer);
  }
}
