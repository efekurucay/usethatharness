import koffi from 'koffi';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import path from 'node:path';

import type { Listener, Program, Pty } from './pty.ts';

/**
 * Terminals on Windows, through the console that node-pty brings, but not through its native code: that
 * changes one list of all terminals from a thread of each, and programs that end together can take the
 * whole process with them. Here everything is called from the one thread of JavaScript.
 *
 * Every terminal is a job. A program belongs to it before its first instruction, and so does all it
 * starts, also a process whose parent is gone. Ending the job ends them all, and so does the end of
 * this process, however it comes.
 */

const EXTENDED_STARTUPINFO_AND_UNICODE = 0x80400;
const USE_STD_HANDLES = 0x100;
const [ATTRIBUTE_PSEUDOCONSOLE, ATTRIBUTE_JOB_LIST] = [0x20016, 0x2000d];
const [JOB_EXTENDED_LIMITS, KILL_ON_JOB_CLOSE] = [9, 0x2000];
/** Of JOBOBJECT_EXTENDED_LIMIT_INFORMATION in 64 bits, and of LimitFlags in it. */
const [LIMITS_SIZE, LIMIT_FLAGS] = [144, 16];
const [PIPE_INBOUND, PIPE_OUTBOUND, PIPE_FIRST_INSTANCE] = [1, 2, 0x80000];
const PIPE_REJECT_REMOTE = 8;
const PIPE_BUFFER = 128 * 1024;
const INVALID = 0xffffffffffffffffn;
/** How soon it is seen that a program ended while another still holds its console. */
const LOOK_MS = 50;

type Handle = bigint;

function load() {
  const kernel = koffi.load('kernel32.dll');
  const root = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const conpty = koffi.load(path.join(root, 'prebuilds', `win32-${process.arch}`, 'conpty', 'conpty.dll'));
  koffi.struct('STARTUPINFOEXW', {
    cb: 'uint32', reserved: 'intptr', desktop: 'intptr', title: 'intptr', x: 'uint32', y: 'uint32', width: 'uint32', height: 'uint32', columns: 'uint32', lines: 'uint32', fill: 'uint32',
    flags: 'uint32', show: 'uint16', reserved2Size: 'uint16', reserved2: 'intptr', input: 'intptr', output: 'intptr', error: 'intptr', attributes: 'void*',
  });
  koffi.struct('PROCESS_INFORMATION', { process: 'uintptr', thread: 'uintptr', pid: 'uint32', tid: 'uint32' });
  return {
    lastError: kernel.func('uint32 __stdcall GetLastError()') as () => number,
    close: kernel.func('bool __stdcall CloseHandle(uintptr)') as (handle: Handle) => boolean,
    createPipe: kernel.func('uintptr __stdcall CreateNamedPipeW(str16, uint32, uint32, uint32, uint32, uint32, uint32, void*)') as (name: string, open: number, mode: number, most: number, out: number, into: number, wait: number, security: null) => Handle | number,
    pipeClient: kernel.func('bool __stdcall GetNamedPipeClientProcessId(uintptr, _Out_ uint32*)') as (pipe: Handle, pid: [number]) => boolean,
    askJob: kernel.func('bool __stdcall QueryInformationJobObject(uintptr, int, void*, uint32, void*)') as (job: Handle, kind: number, info: Buffer, size: number, length: null) => boolean,
    createJob: kernel.func('uintptr __stdcall CreateJobObjectW(void*, void*)') as (security: null, name: null) => Handle | number,
    limitJob: kernel.func('bool __stdcall SetInformationJobObject(uintptr, int, void*, uint32)') as (job: Handle, kind: number, info: Buffer, size: number) => boolean,
    endJob: kernel.func('bool __stdcall TerminateJobObject(uintptr, uint32)') as (job: Handle, code: number) => boolean,
    startAttributes: kernel.func('bool __stdcall InitializeProcThreadAttributeList(void*, uint32, uint32, _Inout_ uint64*)') as (list: Buffer | null, count: number, flags: number, size: [number]) => boolean,
    setConsole: kernel.func('__stdcall', 'UpdateProcThreadAttribute', 'bool', ['void*', 'uint32', 'uintptr', 'uintptr', 'uint64', 'void*', 'void*']) as (list: Buffer, flags: number, attribute: number, value: Handle, size: number, before: null, size2: null) => boolean,
    setJobs: kernel.func('__stdcall', 'UpdateProcThreadAttribute', 'bool', ['void*', 'uint32', 'uintptr', 'void*', 'uint64', 'void*', 'void*']) as (list: Buffer, flags: number, attribute: number, value: Buffer, size: number, before: null, size2: null) => boolean,
    endAttributes: kernel.func('void __stdcall DeleteProcThreadAttributeList(void*)') as (list: Buffer) => void,
    createProcess: kernel.func('bool __stdcall CreateProcessW(str16, void*, void*, void*, bool, uint32, void*, str16, STARTUPINFOEXW*, _Out_ PROCESS_INFORMATION*)') as (
      file: string, line: Buffer, a: null, b: null, inherit: boolean, flags: number, env: Buffer, cwd: string, startup: object, out: { process?: Handle; thread?: Handle; pid?: number }) => boolean,
    listenToCtrlC: kernel.func('bool __stdcall SetConsoleCtrlHandler(void*, bool)') as (handler: null, ignore: boolean) => boolean,
    wait: kernel.func('uint32 __stdcall WaitForSingleObject(uintptr, uint32)') as (handle: Handle, ms: number) => number,
    exitCode: kernel.func('bool __stdcall GetExitCodeProcess(uintptr, _Out_ uint32*)') as (process: Handle, code: [number]) => boolean,
    // COORD is passed in one register: the columns in its lower half.
    createConsole: conpty.func('int __stdcall ConptyCreatePseudoConsole(uint32, uintptr, uintptr, uint32, _Out_ uintptr*)') as (size: number, input: Handle, output: Handle, flags: number, console: [Handle | number]) => number,
    resizeConsole: conpty.func('int __stdcall ConptyResizePseudoConsole(uintptr, uint32)') as (console: Handle, size: number) => number,
    releaseConsole: conpty.func('int __stdcall ConptyReleasePseudoConsole(uintptr)') as (console: Handle) => number,
    closeConsole: conpty.func('void __stdcall ConptyClosePseudoConsole(uintptr)') as (console: Handle) => void,
  };
}
let loaded: ReturnType<typeof load> | undefined;

/**
 * Whether this process ends with another, being in a job that ends what is in it. That of a terminal is one.
 * Of jobs within jobs, Windows tells the innermost only.
 */
export function endsWithAJob(): boolean {
  const limits = Buffer.alloc(LIMITS_SIZE);
  return (loaded ??= load()).askJob(0n, JOB_EXTENDED_LIMITS, limits, LIMITS_SIZE, null) && (limits.readUInt32LE(LIMIT_FLAGS) & KILL_ON_JOB_CLOSE) !== 0;
}

const coord = (cols: number, rows: number): number => cols | (rows << 16);

/** One argument as Windows programs take their command line apart. Not as cmd.exe does: see where it is used. */
export const quoted = (argument: string): string =>
  argument !== '' && !/[\s"]/.test(argument) ? argument : `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;

/** The variables as Windows wants them: each name once whatever its case, in order, and an empty one at the end. */
export function environmentBlock(env: Record<string, string>): Buffer {
  // Without SystemRoot, programs fail to load what they need of Windows.
  const variables = new Map([['SYSTEMROOT', `SystemRoot=${process.env.SystemRoot ?? 'C:\\Windows'}`]]);
  for (const [name, value] of Object.entries(env)) variables.set(name.toUpperCase(), `${name}=${value}`);
  const inOrder = [...variables].sort(([a], [b]) => (a < b ? -1 : 1));
  return Buffer.from(`${inOrder.map(([, variable]) => `${variable}\0`).join('')}\0`, 'utf16le');
}

export function start({ file, args, cwd, env, cols, rows }: Program, listener: Listener): Pty {
  // A .cmd or .bat would be read by cmd.exe, which takes parts of an argument for commands, however quoted.
  if (!/\.exe$/i.test(file)) throw new Error(`${file} is not a program (.exe)`);
  const api = (loaded ??= load());
  // What is undone, last first, when a step fails.
  const undo: (() => void)[] = [];
  const need = <T>(value: T, what: string): T => {
    if (value) return value;
    throw new Error(`${what} failed (Windows error ${api.lastError()})`);
  };
  const owned = (value: Handle | number, what: string): Handle => {
    const handle = BigInt(value);
    need(handle !== 0n && handle !== INVALID, what);
    undo.push(() => api.close(handle));
    return handle;
  };
  try {
    const name = `\\\\.\\pipe\\uth-terminal-${randomUUID()}`;
    const pipe = (end: string, direction: number): Handle =>
      owned(api.createPipe(`${name}-${end}`, direction | PIPE_FIRST_INSTANCE, PIPE_REJECT_REMOTE, 1, PIPE_BUFFER, PIPE_BUFFER, 0, null), 'CreateNamedPipe');
    const [consoleIn, consoleOut] = [pipe('in', PIPE_INBOUND), pipe('out', PIPE_OUTBOUND)];
    const socket = (end: string, at: Handle) => {
      // Each goes one way only. Of the one that is written, the reading side ends at once, which must not end it.
      const one = connect({ path: `${name}-${end}`, allowHalfOpen: true });
      undo.push(() => one.destroy());
      one.on('error', () => one.destroy());
      // libuv opens the pipe within connect(), so it is connected here already. If that ever changes, this says so.
      const client: [number] = [0];
      need(api.pipeClient(at, client) && client[0] === process.pid, 'Connecting to the console');
      return one;
    };
    const [input, output] = [socket('in', consoleIn), socket('out', consoleOut)];
    output.setEncoding('utf8');

    const job = owned(api.createJob(null, null), 'CreateJobObject');
    const limits = Buffer.alloc(LIMITS_SIZE);
    limits.writeUInt32LE(KILL_ON_JOB_CLOSE, LIMIT_FLAGS);
    need(api.limitJob(job, JOB_EXTENDED_LIMITS, limits, LIMITS_SIZE), 'SetInformationJobObject');

    const made: [Handle | number] = [0];
    const result = api.createConsole(coord(cols, rows), consoleIn, consoleOut, 0, made);
    if (result < 0) throw new Error(`The console could not be made (${(result >>> 0).toString(16)})`);
    const pseudo = BigInt(made[0]);
    undo.push(() => api.closeConsole(pseudo));

    const size: [number] = [0];
    api.startAttributes(null, 2, 0, size);
    const attributes = Buffer.alloc(Number(size[0]));
    need(api.startAttributes(attributes, 2, 0, size), 'InitializeProcThreadAttributeList');
    const jobs = Buffer.allocUnsafeSlow(128);
    jobs.writeBigUInt64LE(job);
    const child: { process?: Handle; thread?: Handle; pid?: number } = {};
    try {
      need(api.setConsole(attributes, 0, ATTRIBUTE_PSEUDOCONSOLE, pseudo, 8, null, null), 'UpdateProcThreadAttribute');
      need(api.setJobs(attributes, 0, ATTRIBUTE_JOB_LIST, jobs, 8, null, null), 'UpdateProcThreadAttribute');
      // A process started on its own, as a host is, ignores Ctrl+C, and what it starts would do the same.
      api.listenToCtrlC(null, false);
      const line = Buffer.from(`${[file, ...args].map(quoted).join(' ')}\0`, 'utf16le');
      const startup = { cb: koffi.sizeof('STARTUPINFOEXW'), flags: USE_STD_HANDLES, attributes };
      need(api.createProcess(file, line, null, null, false, EXTENDED_STARTUPINFO_AND_UNICODE, environmentBlock(env), cwd, startup, child), `Starting ${file}`);
    } finally {
      api.endAttributes(attributes);
    }
    const running = BigInt(child.process!);
    api.close(BigInt(child.thread!));
    // The console ends with its last program, after it has sent all their output.
    api.releaseConsole(pseudo);
    // The console has its own of these.
    api.close(consoleIn);
    api.close(consoleOut);

    let over = false;
    let code: number | undefined;
    const look = (): void => {
      if (code !== undefined || api.wait(running, 0) !== 0) return;
      clearInterval(looking);
      const out: [number] = [0];
      api.exitCode(running, out);
      code = out[0] | 0;
      // The whole job, also what it left running on purpose: nothing goes on unseen, and so no process may leave
      // the job either (JOB_OBJECT_LIMIT_BREAKAWAY_OK is not set). With the last of it, the output ends.
      api.endJob(job, 1);
      // A stopped pipe would never report its end.
      output.resume();
      if (output.closed) finish();
    };
    const looking = setInterval(look, LOOK_MS);
    const finish = (): void => {
      if (over || code === undefined) return;
      over = true;
      input.destroy();
      api.closeConsole(pseudo);
      api.close(running);
      api.close(job);
      listener.ended(code);
    };
    output.on('data', (text: string) => listener.data(text));
    output.on('close', () => {
      look();
      finish();
    });

    return {
      pid: child.pid!,
      write: (text) => { if (!over && !input.destroyed) input.write(text); },
      resize: (c, r) => { if (!over) api.resizeConsole(pseudo, coord(c, r)); },
      pause: () => { if (code === undefined) output.pause(); },
      resume: () => { output.resume(); },
      end() {
        if (over) return;
        api.endJob(job, 1);
        output.resume();
      },
    };
  } catch (error) {
    for (const step of undo.reverse()) step();
    throw error;
  }
}
