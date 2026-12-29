import { Client, type Where } from './client.ts';
import { hosts, launch, tidy, type LaunchOptions } from './launch.ts';
import type { About } from '../host/session.ts';
import type { Row } from '../host/wire.ts';
import type { Status } from '../host/status.ts';

/**
 * Characters of output on their way to a pane, above which the host sends no more of this terminal, and below
 * which it sends the picture as it then is. The connection goes on: it also carries the state of all others.
 */
const [MOST_ON_THE_WAY, FEW_ON_THE_WAY] = [2_000_000, 500_000];
const MARK_EVERY = 64 * 1024;

interface Link {
  client: Client;
  /** The one of this version, where new terminals go. */
  current: boolean;
  address: string;
  terminals: Map<number, About>;
}

export interface Program {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export interface Session {
  name: string;
  state: Status['state'];
  message?: string;
  view?: string;
  rowId?: string;
  run?: string;
  /** Null while its program runs. */
  code: number | null;
}

/** To the page. A pane is one time that a terminal is shown. */
export type Event =
  | { type: 'data'; id: number; text: string; mark?: number }
  | { type: 'size'; id: number; cols: number; rows: number }
  | { type: 'detached'; id: number; exitCode: number }
  | ({ type: 'session' } & Session)
  /** Others are there than before. */
  | { type: 'sessions' }
  | { type: 'error'; text: string };

interface Pane {
  link: Link;
  id: number;
  /** From the time its output is left out until it is drawn whole again. */
  behind: boolean;
  marks: Map<number, () => void>;
}

/** The terminals of one project, in the hosts of all versions, and the panes that show them. */
export class Sessions {
  readonly #project: string;
  readonly #options: LaunchOptions;
  readonly #tell: (event: Event) => void;
  readonly #links = new Set<Link>();
  readonly #panes = new Map<number, Pane>();
  #current: Link | undefined;
  #starting: Promise<void> | undefined;
  #telling: NodeJS.Timeout | undefined;
  #told = new Map<string, string>();
  #names = '';
  #mark = 0;
  /** The pane with the keyboard, and whether a person has the window before them. */
  #looked: number | undefined;
  #watched = true;

  constructor(project: string, options: LaunchOptions, tell: (event: Event) => void) {
    this.#project = project;
    this.#options = options;
    this.#tell = tell;
  }

  /** Again only after it failed. */
  start(): Promise<void> {
    return (this.#starting ??= this.#start());
  }

  async #start(): Promise<void> {
    const link = this.#link(async () => {
      const where = await launch(this.#options);
      link.address = where.address;
      return where;
    }, true);
    this.#current = link;
    try {
      await link.client.connect();
      await this.#read(link);
    } catch (error) {
      this.#forget(link);
      this.#current = undefined;
      this.#starting = undefined;
      throw error;
    }
    await this.#others();
    void tidy(this.#options.root).catch(() => {});
  }

  /** Hosts of other versions keep the terminals they have. */
  async #others(): Promise<void> {
    let strange = 0;
    for (const { where, understood } of await hosts(this.#options.root)) {
      if ([...this.#links].some((link) => link.address === where.address)) continue;
      if (!understood) {
        strange++;
        continue;
      }
      const link = this.#link(where, false);
      await link.client.connect().then(() => this.#read(link)).catch(() => {});
    }
    if (strange > 0) this.#tell({ type: 'error', text: 'A terminal host of another version is running. Its terminals can only be shown by that version.' });
  }

  /** Many changes can come at once, and the page draws them once. */
  #changed(): void {
    this.#telling ??= setTimeout(() => {
      this.#telling = undefined;
      const all = this.list();
      const before = this.#told;
      this.#told = new Map(all.map((one) => [one.name, JSON.stringify(one)]));
      for (const one of all) if (before.get(one.name) !== this.#told.get(one.name)) this.#tell({ type: 'session', ...one });
      const names = all.filter(({ code }) => code === null).map(({ name }) => name).join();
      if (names !== this.#names) this.#tell({ type: 'sessions' });
      this.#names = names;
    }, 10);
  }

  #link(where: Where | (() => Promise<Where>), current: boolean): Link {
    const link: Link = {
      current, address: typeof where === 'function' ? '' : where.address, terminals: new Map(),
      client: new Client(where, {
        terminal: (about) => {
          if (about.project !== this.#project) return;
          link.terminals.set(about.id, about);
          this.#look();
          this.#changed();
        },
        gone: (id) => {
          this.#lost(link, id);
          this.#leaveIfDone(link);
        },
        connected: (is) => {
          if (is) void this.#read(link).catch(() => {});
          else if (!current) {
            // Found again, if it is there: only the host of this version is started when it is not.
            this.#forget(link);
            void this.#others().catch(() => {});
          } else this.#tell({ type: 'error', text: 'The connection to the terminals was lost. Connecting again…' });
        },
      }),
    };
    this.#links.add(link);
    return link;
  }

  /** A terminal that is not there any more. Whoever shows it is told that it ended. */
  #lost(link: Link, id: number): void {
    link.terminals.delete(id);
    for (const [pane, one] of this.#panes) {
      if (one.link !== link || one.id !== id) continue;
      this.#panes.delete(pane);
      this.#tell({ type: 'detached', id: pane, exitCode: -1 });
    }
    this.#changed();
  }

  #forget(link: Link): void {
    link.client.close();
    this.#links.delete(link);
    for (const id of [...link.terminals.keys()]) this.#lost(link, id);
  }

  /** To stay connected would keep a host that has nothing left. */
  #leaveIfDone(link: Link): void {
    if (!link.current && link.terminals.size === 0) this.#forget(link);
  }

  async #read(link: Link): Promise<void> {
    const before = [...link.terminals.values()];
    const now = (await link.client.ask<About[]>({ ask: 'list' })).filter((about) => about.project === this.#project);
    link.terminals = new Map(now.map((about) => [about.id, about]));
    const lost = before.filter(({ id }) => !link.terminals.has(id));
    for (const { id } of lost) this.#lost(link, id);
    const ran = lost.filter(({ code }) => code === null).length;
    if (ran > 0) this.#tell({ type: 'error', text: `The terminal host ended, and with it ${ran === 1 ? 'one terminal' : `${ran} terminals`}.` });
    this.#leaveIfDone(link);
    this.#changed();
  }

  list(): Session[] {
    return [...this.#links].flatMap((link) => [...link.terminals.values()].map(({ name, row, status, code }) => ({
      name, state: status.state, ...(status.message ? { message: status.message } : {}), ...row, code,
    })));
  }

  #find(name: string): { link: Link; id: number; code: number | null } | undefined {
    for (const link of this.#links) for (const { id, name: its, code } of link.terminals.values()) if (its === name) return { link, id, code };
    return undefined;
  }

  /** Whether it is there to be shown and typed in. */
  runs(name: string): boolean {
    return this.#find(name)?.code === null;
  }

  /** In the place of one of that name that has ended. */
  async open(name: string, { file, args, cwd, env }: Program, cols: number, rows: number, row?: Row): Promise<void> {
    await this.start();
    const link = this.#current;
    if (!link) throw new Error('The terminal host is not running');
    const ended = this.#find(name);
    if (ended && ended.link !== link) await this.#close(ended);
    const { id } = await link.client.ask<{ id: number }>({ ask: 'open', file, args, cwd, env, cols, rows, project: this.#project, name, ...(row ? { row } : {}) });
    if (!link.terminals.has(id)) await this.#read(link);
  }

  /** Shows it in a pane, first in the size of the pane. */
  attach(pane: number, name: string, cols: number, rows: number): void {
    const found = this.#find(name);
    if (!found) throw new Error('Session has ended');
    const { link, id } = found;
    const { client } = link;
    const shown: Pane = { link, id, behind: false, marks: new Map() };
    // One client draws a terminal once: it goes to the pane that asked last.
    for (const [other, one] of this.#panes) if (one.link === link && one.id === id) this.#panes.delete(other);
    this.#panes.set(pane, shown);

    let onTheWay = 0;
    let leftOut = false;
    let unmarked = 0;
    const screen = {
      resize: (c: number, r: number): void => this.#tell({ type: 'size', id: pane, cols: c, rows: r }),
      write: (text: string, done?: () => void): void => {
        // A picture is not counted: one that is large by itself would be asked for without end.
        if (!done) {
          onTheWay += text.length;
          unmarked += text.length;
        }
        if (!done && unmarked < MARK_EVERY) return this.#tell({ type: 'data', id: pane, text });
        const length = unmarked;
        const mark = ++this.#mark;
        unmarked = 0;
        shown.marks.set(mark, () => {
          onTheWay -= length;
          done?.();
          if (done && !leftOut) shown.behind = false;
          if (!leftOut || onTheWay >= FEW_ON_THE_WAY) return;
          leftOut = false;
          show();
        });
        this.#tell({ type: 'data', id: pane, text, mark });
        if (leftOut || onTheWay <= MOST_ON_THE_WAY) return;
        leftOut = shown.behind = true;
        client.hide(id).catch(() => {});
      },
    };
    const show = (): void => {
      if (this.#panes.get(pane) !== shown) return;
      client.show(id, { screen, ended: (code) => this.#tell({ type: 'detached', id: pane, exitCode: code }) }).catch(() => {});
    };
    client.ask({ ask: 'focus', id }).catch(() => {});
    client.ask({ ask: 'resize', id, cols, rows }).catch(() => {});
    show();
  }

  detach(pane: number): void {
    const shown = this.#panes.get(pane);
    this.#panes.delete(pane);
    shown?.link.client.hide(shown.id).catch(() => {});
  }

  drawn(pane: number, mark: number): void {
    const marks = this.#panes.get(pane)?.marks;
    const done = marks?.get(mark);
    marks?.delete(mark);
    done?.();
  }

  type(pane: number, text: string): void {
    const shown = this.#panes.get(pane);
    if (!shown) return;
    const { link, id, behind } = shown;
    // Not into a picture that is not there yet. One that is behind is seen, only not its latest, and Ctrl+C is wanted most then.
    (behind ? link.client.ask({ ask: 'input', id, text }) : link.client.type(id, text)).catch(() => {});
  }

  resize(pane: number, cols: number, rows: number): void {
    const shown = this.#panes.get(pane);
    shown?.link.client.ask({ ask: 'resize', id: shown.id, cols, rows }).catch(() => {});
  }

  /** The pane that has the keyboard now, or whether the window is before a person. */
  look({ pane = this.#looked, watched = this.#watched }: { pane?: number | undefined; watched?: boolean }): void {
    this.#looked = pane;
    this.#watched = watched;
    const shown = pane === undefined ? undefined : this.#panes.get(pane);
    if (watched && shown) shown.link.client.ask({ ask: 'focus', id: shown.id }).catch(() => {});
    this.#look();
  }

  /** What is finished and before a person's eyes is no news. */
  #look(): void {
    const shown = this.#watched && this.#looked !== undefined ? this.#panes.get(this.#looked) : undefined;
    const state = shown?.link.terminals.get(shown.id)?.status.state;
    if (state === 'done' || state === 'error') shown!.link.client.ask({ ask: 'seen', id: shown!.id }).catch(() => {});
  }

  /** Ends it, with all it started. */
  async stop(name: string): Promise<void> {
    const found = this.#find(name);
    if (found) await this.#close(found);
  }

  async #close({ link, id }: { link: Link; id: number }): Promise<void> {
    await link.client.ask({ ask: 'close', id }).catch((error: unknown) => {
      // With its last terminal a host of another version is left, which can be before its answer.
      if (link.terminals.has(id)) throw error;
    });
  }

  /** The window goes; the terminals stay. */
  leave(): void {
    clearTimeout(this.#telling);
    this.#panes.clear();
    for (const link of this.#links) link.client.close();
    this.#links.clear();
    this.#current = undefined;
  }
}
