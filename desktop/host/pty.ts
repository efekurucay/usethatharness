import { spawn } from 'node-pty';
import { statSync } from 'node:fs';
import path from 'node:path';

import { start as startOnWindows } from './conpty.ts';

export interface Program {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export interface Pty {
  readonly pid: number;
  write(text: string): void;
  resize(cols: number, rows: number): void;
  /** Output waits in the pipe, and in the end the program waits. */
  pause(): void;
  resume(): void;
  /** Ends the program and everything it started. */
  end(): void;
}

export interface Listener {
  data(text: string): void;
  /** Called once, after the last output. */
  ended(code: number): void;
}

export function start(program: Program, listener: Listener): Pty {
  // A bare name would be looked for in the folder of the host and in the current one first.
  if (!path.isAbsolute(program.file)) throw new Error(`${program.file} is not a full path`);
  if (!statSync(program.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${program.cwd}`);
  return (process.platform === 'win32' ? startOnWindows : startWithNodePty)(program, listener);
}

function startWithNodePty({ file, args, cwd, env, cols, rows }: Program, listener: Listener): Pty {
  const pty = spawn(file, args, { name: 'xterm-256color', cwd, env, cols, rows });
  let over = false;
  pty.onData((text) => listener.data(text));
  pty.onExit(({ exitCode }) => {
    over = true;
    listener.ended(exitCode);
  });
  const signal = (name: NodeJS.Signals): void => {
    try {
      process.kill(-pty.pid, name);
    } catch {
      // Gone already.
    }
  };
  return {
    pid: pty.pid,
    write: (text) => { if (!over) pty.write(text); },
    resize: (c, r) => { if (!over) pty.resize(c, r); },
    pause: () => pty.pause(),
    resume: () => pty.resume(),
    end() {
      if (over) return;
      // A stopped pipe would never report its end.
      pty.resume();
      signal('SIGHUP');
      setTimeout(() => { if (!over) signal('SIGKILL'); }, 2000).unref();
    },
  };
}
