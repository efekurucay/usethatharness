import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { Client, type Where } from '../client/client.ts';
import { hosts, launch, tidy, type LaunchOptions } from '../client/launch.ts';
import { frame } from '../host/wire.ts';
import { alive, Drawn, folder, open, read, running, script, sleep, until } from './helpers.ts';

// Never the person's own: every host here lives in the folder of the test, and ends soon after it.
const root = path.join(folder, 'hosts');
const options: LaunchOptions = { root, idle: 400 };
const forever = script('l-forever', "console.log('UP ' + process.pid + ' '); setInterval(() => {}, 1000);");
const here = path.join(import.meta.dirname, '..');

const connected = async (where: Where): Promise<Client> => {
  const client = new Client(where);
  await client.connect();
  return client;
};
const log = (): string => readdirSync(root).map((name) => path.join(root, name, 'host.log')).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8')).join('');
const count = (what: RegExp): number => log().split('\n').filter((line) => what.test(line)).length;
// Read, not asked: to ask is to connect, and that keeps a host.
const ended = (): number => count(/nobody needs it$/);
const allEnded = (): Promise<boolean> => until(() => ended() === count(/ started$/), 'the hosts to end');

/** What a starter tells. One that ends without a word would be waited for without end. */
const said = (one: ChildProcess): Promise<unknown[]> => Promise.race([once(one, 'message'), once(one, 'exit').then(([code]) => Promise.reject(new Error(`the starter ended (${code})`)))]);

test('many starts at once end with one host, which ends when nobody needs it', async () => {
  // On a slow machine the last start can come long after the first: the host must still be there for it.
  const starters = Array.from({ length: 6 }, () => fork(path.join(import.meta.dirname, 'starter.ts'), [root, '4000']));
  try {
    const answers = await Promise.all(starters.map(async (one) => (await said(one))[0] as Where));
    assert.equal(new Set(answers.map((one) => one.address)).size, 1);
    assert.equal(count(/ started$/), 1, log());
    assert.deepEqual(readdirSync(root).filter((name) => !/^[0-9a-f]{16}$/.test(name)), [], 'nothing half made is left');
  } finally {
    // Each keeps the host, and every test after this one waits for its end.
    for (const one of starters) one.kill();
  }
  await allEnded();
  assert.equal(count(/nobody needs it$/), 1, log());
});

test('a host outlives who started it, and Ctrl+C reaches its programs', async () => {
  const starter = fork(path.join(import.meta.dirname, 'starter.ts'), [root, String(options.idle), 'open', ...forever]);
  const where = (await said(starter))[0] as Where & { id: number };
  starter.kill('SIGKILL');
  await once(starter, 'exit');
  await sleep(600);
  const client = await connected(where);
  const [, pid] = await until(async () => /UP (\d+) /.exec(await read(client, where.id)), 'the program');
  assert.ok(alive(Number(pid)));
  assert.deepEqual(await launch(options), { address: where.address, key: where.key, who: 'person' });
  await client.show(where.id, new Drawn());
  await until(() => client.ready(where.id), 'the picture');
  await client.type(where.id, '\x03');
  await until(() => !alive(Number(pid)), 'Ctrl+C to end it');
  await client.ask({ ask: 'close', id: where.id });
  client.close();
  await allEnded();
});

test('two versions run side by side, each with its own terminals', async () => {
  const source = path.join(folder, 'changed');
  mkdirSync(source);
  for (const name of ['host', 'package-lock.json']) cpSync(path.join(here, name), path.join(source, name), { recursive: true });
  for (const name of ['@koromix', '@xterm', 'koffi', 'node-pty']) cpSync(path.join(here, 'node_modules', name), path.join(source, 'node_modules', name), { recursive: true });
  const file = path.join(source, 'host', 'main.ts');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\n// Another version.\n`);
  const before = await launch(options);
  const one = await connected(before);
  const after = await launch({ ...options, source });
  const two = await connected(after);
  const endedBefore = ended();
  assert.notEqual(before.address, after.address);
  assert.equal((await hosts(root)).length, 2);
  const [a, b] = [await open(one, forever), await open(two, forever)];
  await assert.rejects(read(two, a), /there is no terminal/);
  await assert.rejects(new Client({ ...before, key: after.key }).connect(), /key is not right/);
  await one.ask({ ask: 'close', id: a });
  one.close();
  await until(() => ended() === endedBefore + 1, 'the first to end');
  assert.deepEqual(await hosts(root), [{ where: after, understood: true }]);
  assert.match(await until(() => read(two, b), 'the other'), /UP/);

  // What is not used goes; what runs stays, however old it looks.
  const age = (when: Date): void => { for (const name of readdirSync(root)) utimesSync(path.join(root, name, 'connection.json'), when, when); };
  // Asked again, because a process is there for a moment after it said that it ends.
  const left = (many: number): Promise<boolean> => until(async () => { await tidy(root, 0); return readdirSync(root).length === many; }, `${many} versions to be left`);
  age(new Date(0));
  await left(1);
  await tidy(root);
  assert.equal(readdirSync(root).length, 1);
  assert.match(await read(two, b), /UP/);
  await two.ask({ ask: 'close', id: b });
  two.close();
  await allEnded();
  age(new Date());
  await sleep(300);
  await tidy(root);
  assert.equal(readdirSync(root).length, 1, 'used today');
  age(new Date(0));
  await left(0);
});

test('a host is not started where it would end with a terminal', { skip: process.platform === 'win32' ? false : 'Windows Job Objects' }, async () => {
  await using inside = await running();
  const client = await inside.client();
  const id = await open(client, [path.join(import.meta.dirname, 'starter.ts'), path.join(folder, 'inside'), '400']);
  await until(async () => /would end with the program this was started from/.exec((await read(client, id)).replaceAll('\n', ' ')), 'the refusal');
});

test('starts at the moment a host ends, or is tidied away, find one all the same', async () => {
  const before = count(/ started$/);
  for (let i = 0; i < 15; i++) {
    const client = new Client(() => launch({ ...options, idle: 100 }));
    await client.connect();
    client.close();
    await sleep(85 + i * 3);
  }
  await allEnded();
  assert.ok(count(/ started$/) > before + 1, 'some of them met an end');
  for (let i = 0; i < 4; i++) {
    for (const name of readdirSync(root)) if (/^[0-9a-f]{16}$/.test(name)) utimesSync(path.join(root, name, 'connection.json'), new Date(0), new Date(0));
    const [where] = await Promise.all([launch({ ...options, idle: 100 }), tidy(root)]);
    (await connected(where)).close();
    await sleep(250);
  }
});

test('something silent in the place of a host holds nobody up, and is left alone', async () => {
  const where = await launch(options);
  await allEnded();
  await sleep(300);
  const sockets: Socket[] = [];
  const silent = createServer((socket) => { sockets.push(socket.on('error', () => {})); }).listen(where.address);
  await once(silent, 'listening');
  for (const name of readdirSync(root)) utimesSync(path.join(root, name, 'connection.json'), new Date(0), new Date(0));
  const began = performance.now();
  const [listed, , failure] = await Promise.all([hosts(root), tidy(root), launch({ ...options, timeToStart: 2500 }).catch((error: Error) => error)]);
  assert.deepEqual(listed, []);
  assert.match(String(failure), /did not answer/);
  assert.ok(performance.now() - began < 6000);
  assert.ok(readdirSync(root).length > 0);
  for (const socket of sockets) socket.destroy();
  silent.close();
  await once(silent, 'close');
});

test('a host that speaks another version is listed as one, and a damaged folder is made again', async () => {
  const where = await launch(options);
  await allEnded();
  await sleep(300);
  const other = createServer((socket) => { socket.on('error', () => {}).write(frame({ hello: 99, nonce: 'n' })); }).listen(where.address);
  await once(other, 'listening');
  assert.deepEqual(await hosts(root), [{ where, understood: false }]);
  await assert.rejects(launch(options), /Something else answers/);
  other.close();
  await once(other, 'close');
  const [name] = readdirSync(root);
  writeFileSync(path.join(root, name!, 'connection.json'), '{"addr');
  const again = await launch(options);
  // A Unix socket reuses the version's path. A replacement must use a fresh key.
  assert.ok(again.key !== where.key, 'replacement host must rotate credentials');
  if (process.platform === 'win32') assert.notEqual(again.address, where.address);
  await allEnded();
});

test('starting is quick', async () => {
  await (await connected(await launch(options))).close();
  await allEnded();
  const began = performance.now();
  await launch(options);
  const took = performance.now() - began;
  const from = performance.now();
  await launch(options);
  console.log(`started in ${took.toFixed(0)} ms, found in ${(performance.now() - from).toFixed(0)} ms`);
  assert.ok(took < 3000);
  await allEnded();
});

test('nothing of the hosts of these tests is left', { skip: process.platform === 'win32' ? false : 'asks Windows' }, () => {
  const left = execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${root}*' }).Count`], { encoding: 'utf8' });
  assert.equal(left.trim(), '0');
});
