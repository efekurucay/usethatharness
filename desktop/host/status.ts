/**
 * What the programs in a terminal say about themselves: OSC 7501, the Program Status Protocol
 * (https://www.superlogical.com/rex/docs/build/program-status.md). Claude Code reports this way once
 * a terminal has answered its question.
 */

const STATES = ['blocked', 'error', 'working', 'done', 'idle'] as const;
export type State = (typeof STATES)[number];
const KINDS = ['permission', 'question', 'auth'] as const;
export type Kind = (typeof KINDS)[number];

export interface Report {
  state: State;
  kind?: Kind;
  progress?: number;
  app?: string;
  title?: string;
  message?: string;
}

/** Of a whole terminal. "unknown" is said when nothing reported: a guess of "idle" would hide a question. */
export interface Status extends Omit<Report, 'state'> {
  state: State | 'unknown';
}

export const SUPPORTED = '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\';

const MOST_RECORDS = 256;
const ID = /^(?=.{1,128}$)[\w.+-]{1,32}(?:\/[\w.+-]{1,32}){0,7}$/;

/** Undefined when the text must not be believed. */
function decoded(value: string, most: number): string | undefined {
  if (value.length > most || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return undefined;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'base64'));
    return /[\0-\x1f\x7f-\x9f]/.test(text) ? undefined : text;
  } catch {
    return undefined;
  }
}

export class Reports {
  #records = new Map<string, Report>();

  /** The body of one OSC 7501. Answers whether anything changed. */
  apply(body: string): boolean {
    // The limit is for the whole sequence: ESC ] 7501 ; and the two bytes that end it.
    if (body.length > 4096 - 9) return false;
    const pairs = new Map<string, string>();
    for (const pair of body.split(':')) {
      const [, key, value] = /^\s*([a-z]{1,16})\s*=\s*([\w.,+/=-]*)\s*$/.exec(pair) ?? [];
      if (key !== undefined) pairs.set(key, value!);
    }
    const id = pairs.get('id') ?? '';
    const state = pairs.get('state');
    if (id !== '' && !ID.test(id)) return false;
    if (state === 'clear') return this.#clear(id);
    if (!STATES.includes(state as State)) return false;

    const report: Report = { state: state as State };
    for (const [key, name, most] of [['msg', 'message', 2732], ['title', 'title', 256]] as const) {
      const value = pairs.get(key);
      if (value === undefined) continue;
      const text = decoded(value, most);
      if (text === undefined) return false;
      report[name] = text;
    }
    const kind = pairs.get('kind');
    if (state === 'blocked' && KINDS.includes(kind as Kind)) report.kind = kind as Kind;
    const progress = pairs.get('progress');
    if ((state === 'working' || state === 'blocked') && progress && /^\d{1,3}$/.test(progress) && Number(progress) <= 100) report.progress = Number(progress);
    const app = pairs.get('app');
    if (app && /^[\w.+-]{1,32}$/.test(app)) report.app = app;

    // Put last: the first is then the one that has waited longest.
    this.#records.delete(id);
    this.#records.set(id, report);
    if (this.#records.size > MOST_RECORDS) this.#records.delete(this.#records.keys().next().value!);
    return true;
  }

  #clear(id: string): boolean {
    return this.#drop((_, key) => id === '' || key === id || key.startsWith(`${id}/`));
  }

  #drop(goes: (report: Report, id: string) => boolean): boolean {
    const before = this.#records.size;
    for (const [id, report] of this.#records) if (goes(report, id)) this.#records.delete(id);
    return this.#records.size !== before;
  }

  /** The terminal was reset. */
  reset(): boolean {
    return this.#clear('');
  }

  /** A shell asks for its next command, so what it ran before is over. */
  prompt(): boolean {
    return this.#drop(({ state }) => state === 'working' || state === 'blocked');
  }

  ended(): boolean {
    return this.#drop(({ state }) => state !== 'done' && state !== 'error');
  }

  /** A person has looked: finished work is no news any more. */
  seen(): boolean {
    let changed = false;
    for (const report of this.#records.values()) {
      if (report.state !== 'done' && report.state !== 'error') continue;
      report.state = 'idle';
      changed = true;
    }
    return changed;
  }

  /** The one of all reports that needs a person most; the latest among equals. */
  get status(): Status {
    let first: [string, Report] | undefined;
    for (const entry of this.#records) if (!first || STATES.indexOf(entry[1].state) <= STATES.indexOf(first[1].state)) first = entry;
    if (!first) return { state: 'unknown' };
    const [id, report] = first;
    return { ...report, ...(report.app ? {} : this.#appAbove(id)) };
  }

  #appAbove(id: string): { app?: string } {
    for (let at = id; at !== ''; ) {
      at = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : '';
      const app = this.#records.get(at)?.app;
      if (app) return { app };
    }
    return {};
  }
}
