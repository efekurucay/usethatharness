import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { Sessions, type Event } from '../client/sessions.ts';
import { environment, folder, script, sleep, until } from './helpers.ts';

const options = { source: path.join(import.meta.dirname, '..'), root: path.join(folder, 'sessions'), node: process.execPath, idle: 1500 };
const program = (name: string, text: string) => ({ file: process.execPath, args: script(name, text), cwd: folder, env: environment });
const echo = "process.stdin.setRawMode(true); process.stdout.write('READY'); process.stdin.on('data', (d) => process.stdout.write(d));";
const end = async (...all: Sessions[]): Promise<void> => {
  for (const one of all) for (const { name } of one.list()) await one.stop(name);
  for (const one of all) one.leave();
  // Until the host has ended, which holds its folder.
  await sleep(3000);
};

test('sessions belong to a project, are found again by another window, and are opened once', async () => {
  let shown = '';
  const tell = (event: Event): void => { if (event.type === 'data') { shown += event.text; if (event.mark) setImmediate(() => second.drawn(event.id, event.mark!)); } };
  const first = new Sessions('/one', options, () => {});
  const second = new Sessions('/one', options, tell);
  const other = new Sessions('/two', options, () => {});
  try {
    await first.open('work', program('echo', echo), 80, 24);
    first.leave();
    await Promise.all([second.start(), other.start()]);
    assert.deepEqual(second.list().map(({ name, code }) => [name, code]), [['work', null]]);
    assert.deepEqual(other.list(), []);
    second.attach(1, 'work', 80, 24);
    await until(() => shown.includes('READY'), 'what it showed');
    await until(() => { second.type(1, 'x'); return shown.includes('READYx') || shown.endsWith('x'); }, 'what is typed');
    await assert.rejects(second.open('work', program('echo', echo), 80, 24), /open already/);
    // One that has ended gives its name free.
    await second.open('short', program('short', "console.log('BYE')"), 80, 24);
    await until(() => second.list().some(({ name, code }) => name === 'short' && code === 0), 'its end');
    await second.open('short', program('short', "console.log('BYE')"), 80, 24);
    assert.equal(second.list().filter(({ name }) => name === 'short').length, 1);
  } finally {
    await end(second, other);
  }
});

test('a pane that does not draw holds up no other session, and is shown the latest when it draws again', async () => {
  let drawing = true;
  const marks: number[] = [];
  let [sent, last] = [0, ''];
  const sessions: Sessions = new Sessions('/flood', options, (event) => {
    if (event.type !== 'data') return;
    sent += event.text.length;
    last = (last + event.text).slice(-4000);
    if (event.mark === undefined) return;
    if (drawing) setImmediate(() => sessions.drawn(1, event.mark!));
    else marks.push(event.mark);
  });
  try {
    // Says when it said it, with a new state each time.
    await sessions.open('clock', program('clock', "let n = 0; setInterval(() => process.stdout.write('\\x1b]7501;state=' + (n++ % 2 ? 'working' : 'blocked:kind=question') + ':msg=' + Buffer.from(String(Date.now())).toString('base64') + '\\x1b\\\\'), 50);"), 100, 30);
    await sessions.open('flood', program('flood', "process.stdin.setRawMode(true); let on = true; process.stdin.on('data', () => { on = false; }); (function f() { if (!on) return process.stdout.write('STOPPED'); process.stdout.write((Date.now() + ' ' + 'z'.repeat(80) + '\\r\\n').repeat(500), () => setImmediate(f)); })();"), 100, 30);
    sessions.attach(1, 'flood', 100, 30);
    await until(() => sent > 3_000_000, 'the flood');
    drawing = false;
    await sleep(1000);
    const before = sent;
    let oldest = 0;
    const states = new Set<string>();
    for (let i = 0; i < 100; i++) {
      await sleep(15);
      const { state, message } = sessions.list().find(({ name }) => name === 'clock')!;
      oldest = Math.max(oldest, Date.now() - Number(message));
      states.add(state);
    }
    assert.ok(oldest < 500, `the state of the other was ${oldest} ms old`);
    assert.deepEqual([...states].sort(), ['blocked', 'working']);
    assert.equal(sent, before, 'nothing more is sent to a pane that does not draw');

    sessions.type(1, 'q');
    await sleep(300);
    drawing = true;
    for (const mark of marks.splice(0)) sessions.drawn(1, mark);
    await until(() => last.includes('STOPPED'), 'what it shows now, after a key that was typed while it was behind');
  } finally {
    await end(sessions);
  }
});

test('after an update of the app a session of the version before is found, and can be stopped', async () => {
  const source = path.join(folder, 'updated');
  for (const name of ['host', 'package-lock.json', ...['@koromix', '@xterm', 'koffi', 'node-pty'].map((one) => path.join('node_modules', one))]) cpSync(path.join(options.source, name), path.join(source, name), { recursive: true });
  appendFileSync(path.join(source, 'host', 'main.ts'), '// another version\n');
  const before = new Sessions('/update', options, () => {});
  const after = new Sessions('/update', { ...options, source }, () => {});
  try {
    await before.open('work', program('echo', echo), 80, 24);
    before.leave();
    await after.start();
    assert.deepEqual(after.list().map(({ name, code }) => [name, code]), [['work', null]]);
    await after.stop('work');
    assert.deepEqual(after.list(), []);
  } finally {
    await end(after);
  }
});

const cli = path.join(import.meta.dirname, '..', '..', 'target', 'debug', 'uth.exe');
test('a project action finishes its own way of stopping after Ctrl+C', { skip: !existsSync(cli) && 'uth is not built' }, async () => {
  const root = path.join(folder, 'action');
  mkdirSync(root);
  const said = path.join(root, 'said');
  const [file] = script('stopping', `process.once('SIGINT', () => { process.on('SIGINT', () => {}); console.log('STOPPING'); setTimeout(() => { require('fs').writeFileSync(${JSON.stringify(said)}, 'cleaned'); process.exit(7); }, 700); }); setInterval(() => {}, 1000); console.log('READY');`);
  writeFileSync(path.join(root, 'uth.workspace.json'), JSON.stringify({ serve: { description: 'Serve', argv: [process.execPath, file] } }));
  let shown = '';
  const sessions: Sessions = new Sessions('/action', options, (event) => { if (event.type === 'data') { shown += event.text; if (event.mark) setImmediate(() => sessions.drawn(1, event.mark!)); } });
  try {
    await sessions.open('serve', { file: cli, args: ['workspace', 'run', 'serve'], cwd: root, env: environment }, 80, 24);
    sessions.attach(1, 'serve', 80, 24);
    await until(() => shown.includes('READY'), 'the action');
    await until(() => { if (!shown.includes('STOPPING')) sessions.type(1, '\x03'); return shown.includes('STOPPING'); }, 'Ctrl+C');
    await until(() => sessions.list()[0]?.code != null, 'its end');
    assert.equal(sessions.list()[0]!.code, 7);
    assert.equal(readFileSync(said, 'utf8'), 'cleaned');
  } finally {
    await end(sessions);
  }
});
