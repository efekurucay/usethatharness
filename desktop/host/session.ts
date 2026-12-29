import headless from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';

import { BACKGROUND, CURSOR, FOREGROUND, LINES, numbered, resize } from './screen.js';
import { start, type Program, type Pty } from './pty.ts';
import type { Row } from './wire.ts';
import { Reports, SUPPORTED, type Status } from './status.ts';

/** Output within this time of the last is sent together: a screen shows no more than one picture in it. */
const BATCH_MS = 5;
/** Characters waiting to be drawn on the screen kept here, above which the program has to wait. */
const [MOST_WAITING, FEW_WAITING] = [1_000_000, 200_000];

/** As programs ask for a colour, and are told it: rgb:1b1b/1c1c/1f1f. */
const spoken = (colour: string): string => `rgb:${colour.slice(1).replace(/../g, '$&$&/').slice(0, -1)}`;

export interface Snapshot {
  /** How many characters of output it holds. What comes after it begins there. */
  at: number;
  cols: number;
  rows: number;
  /** What to write to an empty terminal of this size to see the same. */
  screen: string;
}

export interface Viewer {
  snapshot(snapshot: Snapshot): void;
  output(text: string, at: number): void;
  size(cols: number, rows: number): void;
  ended(code: number): void;
}

export interface About {
  id: number;
  /** The folder of the project it belongs to, and its name there. */
  project: string;
  name: string;
  row?: Row;
  title: string;
  cwd: string;
  cols: number;
  rows: number;
  status: Status;
  /** Null while it runs. */
  code: number | null;
}

/**
 * One terminal: the program, and the screen it has drawn, which is kept here so that it is whole for
 * whoever looks later, with or without a window.
 */
export class Session {
  readonly id: number;
  readonly project: string;
  readonly name: string;
  readonly #row: Row | undefined;
  /** What a program in it shows to be let in, and to be known as part of it. */
  readonly key: string;
  readonly #cwd: string;
  readonly #pty: Pty;
  readonly #screen: headless.Terminal;
  readonly #serializer = new SerializeAddon();
  readonly #reports = new Reports();
  readonly #changed: () => void;
  readonly #viewers = new Map<Viewer, { waiting: ((viewer: Viewer) => void)[] | null }>();
  /** What the picture of the serializer leaves out: a hidden cursor, and the one way the mouse is reported in. */
  #cursorHidden = false;
  #mouse: 1006 | 1016 | undefined;
  #title = '';
  #code: number | null = null;
  #at = 0;
  #batch = '';
  #sent = 0;
  #timer: NodeJS.Timeout | undefined;
  #waiting = 0;
  #paused = false;
  #closed = false;

  constructor(id: number, key: string, { project, name, row }: { project: string; name: string; row?: Row | undefined }, program: Program, changed: () => void) {
    this.id = id;
    this.key = key;
    this.project = project;
    this.name = name;
    this.#row = row;
    this.#cwd = program.cwd;
    this.#changed = changed;
    this.#screen = new headless.Terminal({ cols: program.cols, rows: program.rows, ...LINES });
    // Their types name the terminal of the browser; what they use of it is in this one too.
    this.#screen.loadAddon(this.#serializer as unknown as headless.ITerminalAddon);
    this.#screen.loadAddon(new Unicode11Addon() as unknown as headless.ITerminalAddon);
    this.#screen.unicode.activeVersion = '11';
    this.#listen();
    try {
      this.#pty = start(program, { data: (text) => this.#data(text), ended: (code) => this.#ended(code) });
    } catch (error) {
      this.#screen.dispose();
      throw error;
    }
  }

  #listen(): void {
    const { parser } = this.#screen;
    const report = (change: boolean): void => { if (change) this.#changed(); };
    parser.registerOscHandler(7501, (body) => {
      if (body === '?') this.#pty.write(SUPPORTED);
      else report(this.#reports.apply(body));
      return true;
    });
    parser.registerOscHandler(133, (body) => {
      if (body.startsWith('A')) report(this.#reports.prompt());
      return false;
    });
    for (const final of ['h', 'l']) {
      parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        for (const mode of params) {
          if (mode === 25) this.#cursorHidden = final === 'l';
          else if (mode === 1006 || mode === 1016) this.#mouse = final === 'h' ? mode : undefined;
        }
        return false;
      });
    }
    parser.registerCsiHandler({ intermediates: '!', final: 'p' }, () => {
      this.#cursorHidden = false;
      return false;
    });
    const tell = (code: string, colour: string | undefined): void => { if (colour) this.#pty.write(`\x1b]${code};${spoken(colour)}\x1b\\`); };
    // The window leaves all of these to the host. A second value is for the next code.
    for (const code of [10, 11, 12]) {
      parser.registerOscHandler(code, (body) => {
        body.split(';').forEach((value, i) => { if (value === '?') tell(String(code + i), [FOREGROUND, BACKGROUND, CURSOR][code + i - 10]); });
        return false;
      });
    }
    parser.registerOscHandler(4, (body) => {
      const values = body.split(';');
      for (let i = 0; i + 1 < values.length; i += 2) if (values[i + 1] === '?') tell(`4;${values[i]}`, numbered(Number(values[i])));
      return false;
    });
    parser.registerEscHandler({ final: 'c' }, () => {
      this.#cursorHidden = false;
      this.#mouse = undefined;
      report(this.#reports.reset());
      return false;
    });
    this.#screen.onTitleChange((title) => {
      this.#title = title.slice(0, 200);
      this.#changed();
    });
    // Answers to what programs ask a terminal. They come from here and never from a window, so that
    // they are given once, and also when nobody looks.
    this.#screen.onData((answer) => this.#pty.write(answer));
  }

  #data(text: string): void {
    this.#at += text.length;
    this.#waiting += text.length;
    this.#screen.write(text, () => {
      this.#waiting -= text.length;
      if (this.#paused && this.#waiting < FEW_WAITING) {
        this.#paused = false;
        this.#pty.resume();
      }
    });
    if (!this.#paused && this.#waiting > MOST_WAITING) {
      this.#paused = true;
      this.#pty.pause();
    }
    if (this.#viewers.size === 0) return;
    this.#batch += text;
    if (this.#timer) return;
    const wait = BATCH_MS - (performance.now() - this.#sent);
    if (wait <= 0) this.#flush();
    else this.#timer = setTimeout(() => this.#flush(), wait);
  }

  #flush(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#batch === '') return;
    this.#sent = performance.now();
    const text = this.#batch;
    const at = this.#at - text.length;
    this.#batch = '';
    this.#tell((viewer) => viewer.output(text, at));
  }

  /** In the order things happened, also to those whose picture is still being made. */
  #tell(what: (viewer: Viewer) => void): void {
    for (const [viewer, state] of this.#viewers) {
      if (state.waiting) state.waiting.push(what);
      else what(viewer);
    }
  }

  #ended(code: number): void {
    this.#flush();
    this.#code = code;
    if (this.#closed) return this.#screen.dispose();
    // After its last output has been read, which can hold its last report.
    this.#screen.write('', () => {
      this.#reports.ended();
      this.#changed();
    });
    this.#tell((viewer) => viewer.ended(code));
  }

  /** Shows it to a viewer: the picture as it is, and then everything after. Again for one that fell behind. */
  attach(viewer: Viewer): void {
    this.#flush();
    const code = this.#code;
    const state: { waiting: ((viewer: Viewer) => void)[] | null } = { waiting: code === null ? [] : [(to) => to.ended(code)] };
    this.#viewers.set(viewer, state);
    const at = this.#at;
    // Called when all output until now is on the screen, and before anything later is.
    this.#screen.write('', () => {
      if (this.#viewers.get(viewer) !== state) return;
      viewer.snapshot({ at, cols: this.#screen.cols, rows: this.#screen.rows, screen: this.#serializer.serialize() + (this.#cursorHidden ? '\x1b[?25l' : '') + (this.#mouse ? `\x1b[?${this.#mouse}h` : '') });
      const waiting = state.waiting!;
      state.waiting = null;
      for (const what of waiting) what(viewer);
    });
  }

  detach(viewer: Viewer): void {
    this.#viewers.delete(viewer);
  }

  input(text: string): void {
    this.#pty.write(text);
  }

  resize(cols: number, rows: number): void {
    this.#flush();
    this.#pty.resize(cols, rows);
    // Each screen changes at the same place in the output, or their lines would break differently.
    this.#screen.write('', () => {
      resize(this.#screen, cols, rows);
      this.#changed();
    });
    this.#tell((viewer) => viewer.size(cols, rows));
  }

  seen(): void {
    if (this.#reports.seen()) this.#changed();
  }

  /** The last lines as plain text. */
  text(lines: number): Promise<string> {
    return new Promise((resolve) => {
      this.#screen.write('', () => {
        const buffer = this.#screen.buffer.active;
        const all: string[] = [];
        for (let i = Math.max(0, buffer.length - Math.max(lines, this.#screen.rows)); i < buffer.length; i++) {
          const line = buffer.getLine(i)!;
          const text = line.translateToString(true);
          if (line.isWrapped && all.length > 0) all[all.length - 1] += text;
          else all.push(text);
        }
        while (all.at(-1) === '') all.pop();
        resolve(all.slice(-lines).join('\n'));
      });
    });
  }

  get about(): About {
    return {
      id: this.id, project: this.project, name: this.name, ...(this.#row ? { row: this.#row } : {}), title: this.#title, cwd: this.#cwd,
      cols: this.#screen.cols, rows: this.#screen.rows, status: this.#reports.status, code: this.#code,
    };
  }

  /** Ends the program with all it started, and lets go of the screen. */
  close(): void {
    this.#closed = true;
    this.#viewers.clear();
    if (this.#code === null) this.#pty.end();
    else this.#screen.dispose();
  }
}
