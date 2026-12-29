import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { PERSON } from '../host/wire.ts';
import { Client, Refused, type Where } from './client.ts';

export interface LaunchOptions {
  /** Where the versions of the host are. */
  root?: string;
  /** The app: its `host` folder and the packages that needs. */
  source?: string;
  /** The Node.js to run it with. A copy is used, so that neither it nor the app is held while a host runs. */
  node?: string;
  idle?: number;
  timeToStart?: number;
}

/**
 * What the process of a host is started with. Of itself, V8 keeps what closed terminals held for as long
 * as nothing new needs memory; so it is told to collect, and to keep little space for new objects.
 */
export const NODE_FLAGS = ['--expose-gc', '--max-semi-space-size=4'];

const ROOT = path.join(process.env.UTH_HOME || path.join(homedir(), '.uth'), 'host');
const SOURCE = path.join(import.meta.dirname, '..');
const NODE = process.platform === 'win32' ? 'node.exe' : 'node';
const PACKAGES = ['@koromix', '@xterm', 'koffi', 'node-pty'];
const IDLE = 5 * 60_000;
const TIME_TO_START = 15_000;
const UNUSED = 24 * 3_600_000;
/** What `host/main.ts` ends with when it would not outlive who started it. */
const WOULD_END = 3;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const isCode = (error: unknown, ...codes: string[]): boolean => codes.includes((error as NodeJS.ErrnoException).code ?? '');

/**
 * The packages count by the lock file, not by what is in their folders.
 *
 * Named for what is in it: a changed host is another version, and never takes the place of one that runs.
 */
function versionOf(source: string, node: string): string {
  const hash = createHash('sha256');
  const files = readdirSync(path.join(source, 'host')).sort().map((name) => path.join('host', name));
  for (const file of [...files, 'package-lock.json']) hash.update(`${file}\0`).update(readFileSync(path.join(source, file))).update('\0');
  const { size, mtimeMs } = statSync(node);
  return hash.update(`${size} ${mtimeMs}`).digest('hex').slice(0, 16);
}

const versions = (root: string): string[] =>
  (existsSync(root) ? readdirSync(root) : []).filter((name) => /^[0-9a-f]{16}$/.test(name)).map((name) => path.join(root, name));

function whereIn(folder: string): Where | undefined {
  try {
    const { address, key } = JSON.parse(readFileSync(path.join(folder, 'connection.json'), 'utf8')) as { address: unknown; key: unknown };
    return typeof address === 'string' && typeof key === 'string' ? { address, key, who: PERSON } : undefined;
  } catch {
    return undefined;
  }
}

function remove(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Windows holds a file of a program for a moment after its end. What is left goes the next time.
  }
}

/** Under another name first, so that nobody finds half of it. For a version whose host does not answer. */
function takeAway(folder: string): boolean {
  const going = `${folder}.${randomUUID()}`;
  try {
    renameSync(folder, going);
  } catch {
    return false;
  }
  remove(going);
  return true;
}

/** A copy of Node.js is 90 MB, so versions share one. Not with where it came from: that must stay free to be updated. */
function putNode(node: string, to: string, root: string): void {
  const { size, mtimeMs } = statSync(node);
  for (const folder of versions(root)) {
    const have = path.join(folder, NODE);
    const its = statSync(have, { throwIfNoEntry: false });
    if (its?.size !== size || Math.abs(its.mtimeMs - mtimeMs) > 1) continue;
    try {
      return linkSync(have, to);
    } catch {
      // Copied then.
    }
  }
  cpSync(node, to, { preserveTimestamps: true });
}

/** Puts a version in its folder, whole or not at all. */
async function install(folder: string, source: string, node: string): Promise<void> {
  const making = `${folder}.${randomUUID()}`;
  mkdirSync(making, { recursive: true, mode: 0o700 });
  try {
    cpSync(path.join(source, 'host'), path.join(making, 'host'), { recursive: true });
    const foreign = new RegExp(`node-pty[\\\\/](?!package\\.json$|lib$|lib[\\\\/]|prebuilds$|prebuilds[\\\\/]${process.platform}-${process.arch}(?:$|[\\\\/]))|\\.pdb$`);
    for (const name of PACKAGES) {
      cpSync(path.join(source, 'node_modules', name), path.join(making, 'node_modules', name), { recursive: true, filter: (from) => !foreign.test(path.relative(source, from)) });
    }
    writeFileSync(path.join(making, 'package.json'), '{ "type": "module" }\n');
    putNode(node, path.join(making, NODE), path.dirname(folder));
    const name = randomBytes(16).toString('hex');
    const address = process.platform === 'win32' ? `\\\\.\\pipe\\uth-host-${name}` : path.join(folder, 'host.sock');
    writeFileSync(path.join(making, 'connection.json'), JSON.stringify({ address, key: randomBytes(32).toString('hex') }), { mode: 0o600 });
    for (let tries = 0; ; tries++) {
      try {
        return renameSync(making, folder);
      } catch (error) {
        // Another start was first. Otherwise a virus scanner may be reading the new files.
        if (whereIn(folder)) return remove(making);
        if (tries === 40 || !isCode(error, 'EPERM', 'EACCES', 'EBUSY')) throw error;
        await sleep(50);
      }
    }
  } catch (error) {
    remove(making);
    throw error;
  }
}

/** "none" only when nothing is there for certain: a host that is slow, or busy ending, is "silent". */
async function ask(where: Where): Promise<'runs' | 'none' | 'silent' | 'refuses'> {
  const client = new Client(where);
  try {
    await client.connect();
    return 'runs';
  } catch (error) {
    if (error instanceof Refused) return 'refuses';
    return isCode(error, 'ENOENT', 'ECONNREFUSED') ? 'none' : 'silent';
  } finally {
    client.close();
  }
}

/** The host of this version, started when it does not run. Any number of starts at once end with one. */
export async function launch({ root = ROOT, source = SOURCE, node = process.execPath, idle = IDLE, timeToStart = TIME_TO_START }: LaunchOptions = {}): Promise<Where> {
  const folder = path.join(root, versionOf(source, node));
  const log = path.join(folder, 'host.log');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NODE_|ELECTRON_)/i.test(name)));
  let starting = false;
  let failed: Error | undefined;
  const start = (): void => {
    starting = true;
    const child = spawn(path.join(folder, NODE), [...NODE_FLAGS, path.join(folder, 'host', 'main.ts'), folder, String(idle)], { cwd: folder, env, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', (error) => {
      starting = false;
      // Gone since it was looked at: it was tidied away, and is put there again.
      if (!isCode(error, 'ENOENT')) failed = error;
    });
    child.on('exit', (code) => {
      // Without a mistake when another start was first; should that host have been about to end, this starts again.
      starting = false;
      if (code === WOULD_END) failed = new Error('The terminal host would end with the program this was started from. Start the app from somewhere else, not from a terminal in it');
      else if (code) failed = new Error(`The terminal host ended at its start (${code}): see ${log}`);
    });
    child.unref();
  };
  for (let end = performance.now() + timeToStart; performance.now() < end; await sleep(25)) {
    const where = whereIn(folder);
    if (!where) {
      if (existsSync(folder) && !takeAway(folder)) throw new Error(`${folder} is damaged and in use: end the programs in it, and start again`);
      await install(folder, source, node);
      // Copying is not waiting: on a slow disk it alone can take as long.
      end = performance.now() + timeToStart;
      continue;
    }
    const state = await ask(where);
    if (state === 'runs') return where;
    if (state === 'refuses') throw new Refused(`Something else answers in the place of the terminal host: see ${folder}`);
    if (failed) throw failed;
    if (state === 'none' && !starting) start();
  }
  throw new Error(`The terminal host did not answer: see ${log}`);
}

/** The hosts there are, of every version: one from before an update keeps its terminals until they end. */
export async function hosts(root = ROOT): Promise<{ where: Where; understood: boolean }[]> {
  const all = versions(root).map(whereIn).filter((where) => where !== undefined);
  const states = await Promise.all(all.map(ask));
  return all.flatMap((where, i) => (states[i] === 'runs' || states[i] === 'refuses' ? [{ where, understood: states[i] === 'runs' }] : []));
}

/** Removes versions that do not run and have not been started for a day, and what is left of removing or making one. */
export async function tidy(root = ROOT, unused = UNUSED): Promise<void> {
  const old = (file: string): boolean => Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) >= unused;
  for (const folder of versions(root)) {
    const where = whereIn(folder);
    if (where && old(path.join(folder, 'connection.json')) && (await ask(where)) === 'none') takeAway(folder);
  }
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    const folder = path.join(root, name);
    if (/^[0-9a-f]{16}\.[0-9a-f-]{36}$/.test(name) && old(folder)) remove(folder);
  }
}
