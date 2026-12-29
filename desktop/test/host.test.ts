import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';

import { Client, Refused } from '../client/client.ts';
import { NODE_FLAGS } from '../client/launch.ts';
import { program } from '../client/program.ts';
import { environmentBlock } from '../host/conpty.ts';
import { Host } from '../host/server.ts';
import type { About } from '../host/session.ts';
import { frame, PERSON, PROTOCOL } from '../host/wire.ts';
import { addressOf, alive, Drawn, folder, open, read, running, script, sleep, until } from './helpers.ts';

const echo = script('echo', "process.stdin.setRawMode(true); process.stdout.write('READY'); process.stdin.on('data', (d) => process.stdout.write(d));");
const forever = script('forever', "console.log('UP'); setInterval(() => {}, 1000);");
const windows = process.platform === 'win32';

test('what is typed arrives, in Turkish and in 200 pasted lines', async () => {
  await using host = await running();
  const client = await host.client();
  const id = await open(client, script('lines', `
    process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdout.write('READY\\r\\n'); let all = '';
    process.stdin.on('data', (d) => { all += d; if (all.endsWith('\\x04')) { const c = require('crypto').createHash('sha1').update(all).digest('hex'); process.stdout.write('GOT ' + all.length + ' ' + c + '\\r\\n' + all.slice(0, 24) + '\\r\\n'); all = ''; } });`));
  const drawn = new Drawn();
  await client.show(id, drawn);
  await until(async () => (await read(client, id)).includes('READY') && client.ready(id), 'the program');
  const { createHash } = await import('node:crypto');
  for (const text of ['ğüşıöç ĞÜŞİÖÇ €\x04', `${Array.from({ length: 200 }, (_, i) => `satır ${i} şöyle bir şey: "çift" 'tek' \\ $x %y%`).join('\r')}\x04`]) {
    await client.type(id, text);
    const expected = `GOT ${text.length} ${createHash('sha1').update(text).digest('hex')}`;
    await until(async () => (await drawn.text()).includes(expected), expected);
  }
  assert.match(await drawn.text(), /ğüşıöç ĞÜŞİÖÇ €/);
});

test('whoever looks in the middle of fast output sees what one who looked all along sees', async () => {
  await using host = await running();
  const [first, second] = [await host.client(), await host.client()];
  const id = await open(first, script('fast', `
    let n = 0; const line = () => '\\x1b[' + (31 + n % 6) + 'm' + n++ + ' şğı 漢字 🙂 ' + 'x'.repeat(n * 7 % 140) + '\\x1b[0m\\r\\n';
    (function more() { if (n >= 40000) return process.stdout.write('\\x1b[1mLAST\\x1b[0m'), setInterval(() => {}, 1000); let s = ''; for (let i = 0; i < 200; i++) s += line(); process.stdout.write(s, () => setImmediate(more)); })();`));
  const all = new Drawn();
  await first.show(id, all);
  const later: Drawn[] = [];
  for (let i = 0; i < 6; i++) {
    await sleep(40);
    // Also with its size changed under way.
    if (i === 3) await first.ask({ ask: 'resize', id, cols: 73, rows: 20 });
    const drawn = new Drawn();
    later.push(drawn);
    if (i % 2) await second.show(id, drawn);
    else await (await host.client()).show(id, drawn);
  }
  await until(async () => (await all.text()).endsWith('LAST'), 'the last line', 30_000);
  await sleep(200);
  const expected = await all.picture();
  assert.match(expected, /^73x20\n/);
  // The second client's own later views took the place of its earlier ones.
  for (const [i, drawn] of later.entries()) if (i % 2 === 0 || i === 5) assert.equal(await drawn.picture(), expected, `view ${i}`);
});

test('a lost connection comes back with the same terminals', async () => {
  await using host = await running();
  const seen: boolean[] = [];
  let refused: Promise<void> | undefined;
  const client = await host.client({ connected: (is) => {
    seen.push(is);
    if (!is) refused = assert.rejects(client.type(id, 'x'), /not shown yet/);
  } });
  const id: number = await open(client, echo);
  const drawn = new Drawn();
  await client.show(id, drawn);
  await until(() => client.ready(id), 'the picture');
  await until(async () => (await drawn.text()).includes('READY'), 'the program');
  // As when the machine slept, or the window's process stalled.
  client.socketForTests!.destroy();
  await until(() => seen.includes(false), 'the loss');
  await refused;
  await until(() => client.ready(id), 'the picture again');
  await client.type(id, 'AFTER');
  await until(async () => (await drawn.text()) === 'READYAFTER', 'the echo');
  assert.deepEqual(seen, [true, false, true]);
});

test('terminals go on when the client is killed', async () => {
  await using host = await running();
  const file = path.join(import.meta.dirname, 'opener.ts');
  const child = spawn(process.execPath, [file, host.address, host.key, folder, ...script('counter', 'let n = 0; setInterval(() => console.log(n++), 20);')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [out] = await once(child.stdout!, 'data') as [Buffer];
  child.kill('SIGKILL');
  await once(child, 'close');
  const client = await host.client();
  const id = Number(out);
  const last = async (): Promise<number> => Number((await read(client, id, 1)).trim());
  const then = await last();
  await until(async () => (await last()) > then + 5, 'more numbers');
});

test('a client that does not read is left behind, and nobody else waits for it', async () => {
  await using host = await running();
  const client = await host.client();
  const slow = await host.client();
  const flood = await open(client, script('flood', "const c = ('y'.repeat(99) + '\\n').repeat(500); let n = 0; (function f() { if (n++ > 1200) return console.log('FLOOD OVER'), setInterval(() => {}, 1000); process.stdout.write(c, f); })();"));
  const quiet = await open(client, echo);
  const [slowView, quickView] = [new Drawn(), new Drawn()];
  await client.show(quiet, quickView);
  await until(() => client.ready(quiet), 'the picture');
  await slow.show(flood, slowView);
  slow.socketForTests!.pause();
  const before = process.memoryUsage().rss;
  let worst = 0;
  for (let i = 0; i < 40; i++) {
    const began = performance.now();
    await client.type(quiet, 'k');
    await until(async () => (await quickView.text()).length >= 'READY'.length + i + 1, 'the echo');
    worst = Math.max(worst, performance.now() - began);
  }
  await until(async () => (await read(client, flood, 1)).includes('FLOOD OVER'), 'the end of the flood', 60_000);
  const grown = (process.memoryUsage().rss - before) / 1e6;
  assert.ok(worst < 500, `an echo beside it took ${worst} ms`);
  assert.ok(grown < 250, `the host grew by ${grown} MB`);
  slow.socketForTests!.resume();
  await until(async () => (await slowView.text()).endsWith('FLOOD OVER'), 'the slow client to catch up');
  const whole = new Drawn();
  await client.show(flood, whole);
  await until(() => client.ready(flood), 'the picture');
  assert.equal(await slowView.picture(), await whole.picture());
});

test('only who knows the key gets in, and both sides must know it', async () => {
  await using host = await running();
  const wrong = (who: string, key: string): Promise<void> => new Client({ address: host.address, who, key }).connect();
  await assert.rejects(wrong('person', 'f'.repeat(64)), (error: Error) => error instanceof Refused && /key is not right/.test(error.message));
  await assert.rejects(wrong('person', ''), /key is not right/);

  const said = async (first: Buffer): Promise<string> => {
    const socket = connect(host.address);
    let all = '';
    socket.on('data', (d) => { all += d.toString('latin1'); });
    socket.on('error', () => {});
    socket.write(first);
    await Promise.race([once(socket, 'close'), sleep(1500)]);
    assert.ok(socket.destroyed, 'the host hung up');
    return all;
  };
  assert.match(await said(frame({ hello: PROTOCOL + 1, who: 'person', nonce: 'x', proof: 'x' })), /speaks version 1, not 2/);
  assert.match(await said(frame({ n: 1, ask: 'list' })), /say hello first/);
  for (const body of ['5', 'null', '"hello"', 'true']) {
    assert.doesNotMatch(await said(Buffer.concat([Buffer.from([0, 0, 0, body.length, 0]), Buffer.from(body)])), /refused|welcome/, body);
  }
  assert.doesNotMatch(await said(Buffer.from([0, 0, 0x20, 0, 0])), /refused|welcome/, 'a stranger announces 8 KB');
  for (const junk of [Buffer.from('GET / HTTP/1.1\r\n\r\n'), Buffer.from([0xff, 0xff, 0xff, 0xff, 0]), Buffer.from([0, 0, 0, 2, 0, 0x7b, 0x7b]), Buffer.from([0, 0, 0, 20, 1, ...new Uint8Array(20)])]) {
    assert.doesNotMatch(await said(junk), /welcome/);
  }

  // Another program under the host's name is not told anything it could use.
  const { createServer } = await import('node:net');
  const { listen } = await import('../host/wire.ts');
  const heard: unknown[] = [];
  const name = `${host.address}-false`;
  const impostor = createServer((socket) => {
    socket.on('error', () => {});
    socket.write(frame({ hello: PROTOCOL, nonce: 'n' }));
    listen(socket, (message) => {
      heard.push(message);
      socket.write(frame({ welcome: 'trust me' }));
    });
  }).listen(name);
  await once(impostor, 'listening');
  await assert.rejects(new Client({ address: name, who: 'person', key: host.key }).connect(), /not the host it says it is/);
  assert.ok(!JSON.stringify(heard).includes(host.key));
  impostor.close();
});

test('an agent reads the terminals of its own project, and types into none', async () => {
  await using host = await running();
  const person = await host.client();
  const print = (word: string): string[] => script(word, `console.log('${word} ' + process.env.UTH_TERMINAL + ' ' + process.env.UTH_TERMINAL_KEY + ' ' + Object.keys(process.env).filter((k) => /^(UTH_HOST|UTH_TERMINAL|CLAUDE|ORCA)/.test(k)).sort()); setInterval(() => {}, 1000);`);
  const [mine, sibling, other, none, bare] = [
    await open(person, print('mine'), { project: '/one', cols: 250 }), await open(person, print('sibling'), { project: '/one' }), await open(person, print('other'), { project: '/two' }), await open(person, print('none'), { project: '/three' }), await open(person, print('bare')),
  ];
  // With what the program in the terminal was given, and nothing else.
  const [, who, key] = await until(async () => /mine (\d+) ([0-9a-f]{64}) CLAUDE_CONFIG_DIR,UTH_HOST,UTH_TERMINAL,UTH_TERMINAL_KEY$/m.exec(await read(person, mine)), 'its key');
  // Its number written another way is still its number.
  const other16 = await host.client({}, `0x${Number(who).toString(16)}`, key);
  const told: number[] = [];
  const agent = new Client({ address: host.address, who: who!, key: key! }, { terminal: (about) => told.push(about.id) });
  await agent.connect();
  assert.deepEqual((await agent.ask<About[]>({ ask: 'list' })).map((one) => one.id), [mine, sibling]);
  await until(async () => (await read(agent, sibling)).startsWith('sibling'), 'its sibling');
  for (const id of [other, none, 99]) await assert.rejects(read(agent, id), new RegExp(`there is no terminal ${id}`));
  for (const request of [
    { ask: 'input', id: mine, text: 'x' }, { ask: 'close', id: mine }, { ask: 'resize', id: mine, cols: 50, rows: 50 }, { ask: 'attach', id: sibling }, { ask: 'seen', id: mine }, { ask: 'focus', id: mine },
    { ask: 'open', file: process.execPath, args: [], cwd: folder, env: {}, cols: 80, rows: 24, project: '/two', name: 'x' },
  ] as const) await assert.rejects(agent.ask(request as never), /only the person can do that/, request.ask);
  await assert.rejects(new Client({ address: host.address, who: String(other), key: key! }).connect(), /key is not right/);
  await assert.rejects(new Client({ address: host.address, who: 'person', key: key! }).connect(), /key is not right/);
  // One of another project sees itself only.
  const [, itsKey] = await until(async () => /none \d+ ([0-9a-f]{64}) /.exec(await read(person, none)), 'its key');
  const alone = await host.client({}, String(none), itsKey);
  assert.deepEqual((await alone.ask<About[]>({ ask: 'list' })).map((one) => one.id), [none]);
  await person.ask({ ask: 'close', id: other });
  await person.ask({ ask: 'close', id: bare });
  await sleep(100);
  assert.ok(!told.includes(other));
  // With its terminal goes what it was let in for.
  await person.ask({ ask: 'close', id: mine });
  await until(() => agent.socketForTests === undefined && other16.socketForTests === undefined, 'the agent to be let go');
  await assert.rejects(new Client({ address: host.address, who: who!, key: key! }).connect(), /that terminal is gone/);
  agent.close();
});

test('closing a terminal ends all it started, and nothing else', { skip: windows ? false : 'detached descendants require Windows Job Objects' }, async () => {
  await using host = await running();
  const client = await host.client();
  // A program, its child, and a grandchild on its own whose parent then leaves.
  const [grandchild] = script('grandchild', 'setInterval(() => {}, 1000);');
  const [child] = script('child', `const c = require('child_process').spawn(process.execPath, [${JSON.stringify(grandchild)}], { detached: true, stdio: 'ignore' }); c.unref(); console.log('PIDS ' + process.ppid + ' ' + c.pid + ' END');`);
  const tree = script('tree', `require('child_process').spawnSync(process.execPath, [${JSON.stringify(child)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);`);
  const pids = async (id: number): Promise<number[]> => (await until(async () => /PIDS (\d+) (\d+) END/.exec(await read(client, id)), 'the processes')).slice(1).map(Number);
  const [one, two] = [await open(client, tree), await open(client, tree)];
  const [first, second] = [await pids(one), await pids(two)];
  assert.ok([...first, ...second].every(alive));
  const began = performance.now();
  await client.ask({ ask: 'close', id: one });
  await until(() => !first.some(alive), 'all of it to end', 5000);
  assert.ok(performance.now() - began < 1500, `${performance.now() - began} ms`);
  assert.ok(second.every(alive));

  // Its main program ends by itself: what it left goes too.
  process.kill(second[0]!);
  await until(() => !second.some(alive), 'what was left', 5000);
  await until(async () => (await client.ask<About[]>({ ask: 'list' }))[0]?.code !== null, 'its end to be told');
});

test('a program that crashes leaves the others alone, and its screen stays to be read', async () => {
  await using host = await running();
  const client = await host.client();
  const quiet = await open(client, echo);
  const crash = await open(client, script('crash', "console.log('about to'); setTimeout(() => { throw new Error('boom'); }, 300);"));
  const drawn = new Drawn();
  await client.show(crash, drawn);
  await until(() => drawn.code !== undefined, 'its end');
  assert.equal(drawn.code, 1);
  assert.match(await read(client, crash), /about to[^]*boom/);
  const again = new Drawn();
  await client.show(crash, again);
  await until(() => again.code !== undefined, 'its end, told to one who looks later');
  assert.match(await again.text(), /boom/);
  await client.ask({ ask: 'input', id: crash, text: 'x' });
  await client.ask({ ask: 'resize', id: crash, cols: 50, rows: 20 });
  assert.equal((await client.ask<About[]>({ ask: 'list' })).find((one) => one.id === quiet)!.code, null);
  const missing = path.join(folder, 'no such program.exe');
  if (windows) {
    await assert.rejects(open(client, [], { file: missing }), /Starting .* failed \(Windows error 2\)/);
  } else {
    // node-pty can report exec failure through the child's exit status.
    const id = await open(client, [], { file: missing });
    const screen = new Drawn();
    await client.show(id, screen);
    await until(() => screen.code !== undefined, 'failed exec');
    assert.notEqual(screen.code, 0);
  }
  await assert.rejects(client.ask({ ask: 'open', file: process.execPath, args: [], cwd: path.join(folder, 'nowhere'), env: {}, cols: 80, rows: 24, project: 'none', name: 'nowhere' }), /There is no folder/);
  await assert.rejects(open(client, [], { cols: 0 }), /is not a size/);
});

test('the last output of a program is never lost', async () => {
  await using host = await running();
  const client = await host.client();
  const args = script('tail', "process.stdout.write('q'.repeat(200000) + 'THE-END');");
  await Promise.all(Array.from({ length: 10 }, async () => {
    const id = await open(client, args);
    const drawn = new Drawn();
    await client.show(id, drawn);
    await until(() => drawn.code !== undefined, 'its end', 20_000);
    assert.ok((await drawn.text()).endsWith('THE-END'));
  }));
});

test('states arrive for a terminal nobody looks at, without its output', async () => {
  await using host = await running();
  const told: About[] = [];
  const client = await host.client({ terminal: (about) => told.push(about) });
  const id = await open(client, script('reporter', `
    const say = (s) => process.stdout.write('\\x1b]7501;' + s + '\\x1b\\\\'); const later = (ms, f) => setTimeout(f, ms);
    process.stdin.setRawMode(true); let heard = ''; process.stdin.on('data', (d) => { heard += d; });
    say('?');
    later(300, () => { process.stdout.write('\\x1b]7501;state=wor'); later(50, () => process.stdout.write('king:app=claude-code\\x1b\\\\' + 'noise '.repeat(1000))); });
    later(500, () => say('state=blocked:kind=question:msg=' + Buffer.from('Hangisi?').toString('base64')));
    later(700, () => say('state=error:x=' + 'a'.repeat(9000)));
    later(800, () => say('state=done')); later(1000, () => console.log('HEARD ' + JSON.stringify(heard)));`));
  await until(() => told.some((one) => one.status.state === 'done'), 'the last state');
  const states = told.map((one) => one.status.state).filter((state, i, all) => state !== all[i - 1]);
  assert.deepEqual(states, ['unknown', 'working', 'blocked', 'done']);
  assert.deepEqual(told.find((one) => one.status.state === 'blocked')!.status, { state: 'blocked', kind: 'question', message: 'Hangisi?' });
  assert.match(await until(async () => /HEARD .*/.exec(await read(client, id))?.[0], 'what it heard'), /7501;\?:states=idle,working,done,blocked,error/);
  await client.ask({ ask: 'seen', id });
  await until(() => told.at(-1)!.status.state === 'idle', 'it to be seen');
});

test('the size is set by who was typed in last', async () => {
  await using host = await running();
  const [desk, laptop] = [await host.client(), await host.client()];
  const id = await open(desk, echo);
  const at = async (): Promise<string> => { await sleep(100); const [about] = await desk.ask<About[]>({ ask: 'list' }); return `${about!.cols}x${about!.rows}`; };
  await desk.ask({ ask: 'focus', id });
  await laptop.ask({ ask: 'resize', id, cols: 60, rows: 20 });
  assert.equal(await at(), '100x30');
  await laptop.ask({ ask: 'focus', id });
  await laptop.ask({ ask: 'resize', id, cols: 60, rows: 20 });
  assert.equal(await at(), '60x20');
  laptop.close();
  await sleep(100);
  await desk.ask({ ask: 'resize', id, cols: 90, rows: 25 });
  assert.equal(await at(), '90x25');
});

test('arguments arrive as they were given', async () => {
  await using host = await running();
  const client = await host.client();
  const given = ['plain', '', 'two words', '"all quoted"', 'say "hi there" now', 'C:\\path with\\end\\', 'back\\"slash', '%PATH%', '$HOME `x` && echo', 'şğı'];
  const id = await open(client, [...script('args', "console.log(Buffer.from(JSON.stringify(process.argv.slice(2))).toString('base64') + '.'); setInterval(() => {}, 1000);"), ...given], { cols: 900 });
  const [, seen] = await until(async () => /^([\w+/=]+)\./.exec(await read(client, id)), 'the arguments');
  assert.deepEqual(JSON.parse(Buffer.from(seen!, 'base64').toString()), given);
});

test('a host without terminals and clients says so', async () => {
  let idle = 0;
  await using greeted = await running({ idle: { after: 100, then: () => idle++ } });
  // One who has not said who it is yet.
  const socket = connect(greeted.address).on('error', () => {});
  await sleep(400);
  assert.equal(idle, 0, 'someone is being greeted');
  socket.destroy();
  await until(() => idle === 1, 'the host to be idle');
  idle = 0;
  await using host = await running({ idle: { after: 200, then: () => idle++ } });
  const client = await host.client();
  const id = await open(client, forever);
  client.close();
  await sleep(500);
  assert.equal(idle, 0, 'a terminal is left');
  const again = await host.client();
  await again.ask({ ask: 'close', id });
  await sleep(400);
  assert.equal(idle, 0, 'someone is connected');
  again.close();
  await until(() => idle === 1, 'the host to be idle');
});

test('nobody but this user can open the pipe', { skip: windows ? false : 'checked on Windows; elsewhere the folder of the socket decides' }, async () => {
  await using host = await running();
  const name = host.address.replace('\\\\.\\pipe\\', '');
  const child = spawn('powershell', ['-NoProfile', '-Command', `$p=New-Object IO.Pipes.NamedPipeClientStream('.','${name}','InOut'); $p.Connect(2000); $p.GetAccessControl().Access | % { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value + ' ' + $_.PipeAccessRights }; 'ME ' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  await once(child, 'close');
  const me = /ME (\S+)/.exec(out)?.[1];
  assert.ok(me, out);
  const writers = out.split(/\r?\n/).filter((line) => /^S-1/.test(line) && /Write|FullControl/.test(line)).map((line) => line.split(' ')[0]);
  // The system and the machine's administrators can do anything here in any case.
  assert.deepEqual(writers.filter((sid) => ![me, 'S-1-5-18', 'S-1-5-32-544'].includes(sid!)), [], out);
});

test('many programs that end together leave the host whole, and nothing behind', { skip: windows ? false : 'the handles are those of Windows' }, async () => {
  const address = addressOf('ends');
  const child = fork(path.join(import.meta.dirname, 'host-process.ts'), [address, 'key'], { execArgv: NODE_FLAGS });
  await once(child, 'message');
  const client = new Client({ address, who: PERSON, key: 'key' });
  await client.connect();
  const args = script('together', "process.stdin.setRawMode(true); process.stdin.once('data', () => process.exit(7)); console.log('UP');");
  const list = (): Promise<About[]> => client.ask<About[]>({ ask: 'list' });
  const round = async (): Promise<void> => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => open(client, args)));
    for (const id of ids) await until(async () => (await read(client, id)).includes('UP'), 'the program');
    for (const id of ids) void client.ask({ ask: 'input', id, text: 'x' });
    await until(async () => (await list()).every((one) => one.code !== null), 'all to end');
    assert.ok((await list()).every((one) => one.code === 7));
    for (const id of ids) await client.ask({ ask: 'close', id });
  };
  const held = (): number[] => execFileSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${child.pid}; "$($p.HandleCount) $($p.Threads.Count)"`], { encoding: 'utf8' }).trim().split(' ').map(Number);
  await round();
  const [handles, threads] = held();
  for (let i = 0; i < 3; i++) await round();
  child.send('fail');
  assert.deepEqual((await once(child, 'message'))[0], { failed: 'Error: a mistake over one terminal' });
  await round();
  const [handlesNow, threadsNow] = held();
  assert.ok(handlesNow! - handles! < 20, `${handlesNow! - handles!} handles are left of 80 terminals`);
  assert.ok(threadsNow! - threads! < 5, `${threadsNow! - threads!} threads are left of 80 terminals`);
  client.close();
  child.disconnect();
  await once(child, 'exit');
});

test('text for a program is never read as a command', { skip: windows ? false : 'cmd.exe is on Windows' }, async () => {
  await using host = await running();
  const client = await host.client();
  const bin = path.join(folder, 'bin');
  mkdirSync(path.join(bin, 'node_modules', 'tool'), { recursive: true });
  const js = path.join(bin, 'node_modules', 'tool', 'cli.js');
  writeFileSync(js, "console.log('GOT ' + JSON.stringify(process.argv.slice(2)) + ' END'); setInterval(() => {}, 1000);");
  writeFileSync(path.join(bin, 'tool.cmd'), '@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\tool\\cli.js" %*\r\n');
  writeFileSync(path.join(bin, 'other.cmd'), '@echo off\r\necho RAN %*\r\n');
  for (const file of [path.join(bin, 'tool.cmd'), path.join(bin, 'other.CMD'), path.join(bin, 'x.bat'), `${path.join(bin, 'other.cmd')} `, `${path.join(bin, 'other.cmd')}.`, path.join(bin, 'tool')]) {
    await assert.rejects(open(client, ['x'], { file }), /is not a program/, file);
  }
  for (const file of ['node.exe', 'node', '.\\node.exe', '']) await assert.rejects(open(client, ['x'], { file }), /is not a full path/, file);

  const env = { Path: ['relative', bin, path.dirname(process.execPath)].join(';') };
  const found = program('tool', env);
  assert.deepEqual(found, { file: process.execPath, args: [js] });
  assert.deepEqual(program(path.join(bin, 'tool.cmd'), env), found);
  assert.throws(() => program('other', env), /cannot be started safely/);
  assert.throws(() => program('nothing', env), /There is no program nothing/);
  const given = ['a" & echo INJECTED & "b', '%USERNAME%', '^&|<>', '!x!'];
  const id = await open(client, [...found.args, ...given], { file: found.file, cols: 300 });
  const [, got] = await until(async () => /GOT (.*) END/.exec(await read(client, id)), 'the arguments');
  assert.deepEqual(JSON.parse(got!), given);
});

test('the variables of a program are whole and in order', { skip: windows ? false : 'as Windows wants them' }, () => {
  const block = (env: Record<string, string>): string => environmentBlock(env).toString('utf16le');
  assert.equal(block({}), `SystemRoot=${process.env.SystemRoot}\0\0`);
  assert.equal(block({ b: '2', Path: 'x', PATH: 'y', A: '1', systemroot: 'Z' }), 'A=1\0b=2\0PATH=y\0systemroot=Z\0\0');
});

test('another host in the place of one shows nothing of its own as an old terminal', async () => {
  const [address, key] = [addressOf('again'), 'key'];
  const start = async (): Promise<Host> => {
    const host = new Host({ address, key });
    await host.listen();
    return host;
  };
  const first = await start();
  const gone: number[] = [];
  let connected = 0;
  const client = new Client({ address, who: PERSON, key }, { gone: (id) => gone.push(id), connected: (is) => { connected += Number(is); } });
  await client.connect();
  const args = script('own', "console.log(process.env.UTH_TERMINAL_KEY + '.'); setInterval(() => {}, 1000);");
  const old = await open(client, args);
  const [, oldKey] = await until(async () => /([0-9a-f]{64})\./.exec(await read(client, old)), 'its key');
  await client.show(old, new Drawn());
  first.close();
  client.socketForTests!.destroy();
  await sleep(100);
  const second = await start();
  await until(() => connected === 2, 'the other host');
  const now = await open(client, args);
  await until(() => gone.length > 0, 'the old terminal to be gone');
  assert.deepEqual(gone, [old]);
  assert.notEqual(now, old);
  assert.equal(client.ready(old), false);
  await assert.rejects(new Client({ address, who: String(old), key: oldKey! }).connect(), /that terminal is gone/);
  await assert.rejects(new Client({ address, who: String(now), key: oldKey! }).connect(), /key is not right/);
  client.close();
  second.close();
});

test('what is typed after a change of the width goes where the cursor is', async () => {
  await using host = await running();
  const client = await host.client();
  for (const [name, written] of [['narrow', 'k'.repeat(600)], ['wide', 'a漢字🙂'.repeat(90)], ['short', 'k'.repeat(120)]] as const) {
    const id = await open(client, echo, { cols: 148 });
    const drawn = new Drawn();
    await client.show(id, drawn);
    await until(async () => (await drawn.text()).includes('READY') && client.ready(id), 'the program');
    await client.type(id, written);
    const flat = async (): Promise<string> => (await read(client, id)).replaceAll('\n', '');
    let expected = `READY${written}`;
    await until(async () => (await flat()) === expected, 'what is written');
    for (const cols of [146, 61, 148, 100, 33, 170]) {
      await client.ask({ ask: 'resize', id, cols, rows: 40 });
      await sleep(120);
      await client.type(id, 'z');
      expected += 'z';
      await until(async () => (await flat()) === expected, `${name} at ${cols}: ${JSON.stringify((await flat()).slice(-60))}`, 2000);
    }
    const late = new Drawn();
    const now = await drawn.picture();
    await client.show(id, late);
    await until(() => client.ready(id), 'the picture');
    assert.equal(await late.picture(), now, name);
    await client.ask({ ask: 'close', id });
  }
});

test('colours that a program asks for are told by the host, and modes come back as they were set last', async () => {
  await using host = await running();
  const client = await host.client();
  const says = "process.stdin.setRawMode(true); let all = ''; process.stdin.on('data', (d) => { all += d; }); setTimeout(() => process.stdout.write(JSON.stringify(all) + 'END'), 700); process.stdout.write(";
  const asks = await open(client, script('colours', `${says}'\\x1b]4;1;?;16;?;231;?;232;?\\x1b\\\\\\x1b]10;?;?;?\\x1b\\\\\\x1b]12;?\\x07');`), { cols: 1000 });
  await until(async () => (await read(client, asks)).includes('END'), 'the answers');
  const answers = [...(await read(client, asks)).matchAll(/\](\d+(?:;\d+)?);rgb:([\da-f/]+)/g)].map(([, code, colour]) => `${code} ${colour}`);
  assert.deepEqual(answers, ['4;1 cccc/0000/0000', '4;16 0000/0000/0000', '4;231 ffff/ffff/ffff', '4;232 0808/0808/0808', '10 d9d9/dfdf/e6e6', '11 1010/1212/1717', '12 aaaa/baba/ffff', '12 aaaa/baba/ffff']);

  for (const [name, set, hidden, mouse] of [
    ['last', '\\x1b[?1016h\\x1b[?1006h\\x1b[?25l', true, 'SGR'],
    ['other', '\\x1b[?1006h\\x1b[?1016h', false, 'SGR_PIXELS'],
    ['off', '\\x1b[?1016h\\x1b[?1006h\\x1b[?1016l', false, 'DEFAULT'],
    ['soft', '\\x1b[?1006h\\x1b[?25l\\x1b[!p', false, 'SGR'],
  ] as const) {
    const id = await open(client, script(`modes-${name}`, `process.stdout.write('\\x1b[?1000h${set}READY'); setInterval(() => {}, 1000);`));
    await until(async () => (await read(client, id)).includes('READY'), 'the modes');
    const drawn = new Drawn();
    await client.show(id, drawn);
    await until(() => client.ready(id), 'the picture');
    await drawn.text();
    const { coreService, coreMouseService } = (drawn.terminal as unknown as { _core: { coreService: { isCursorHidden: boolean }; coreMouseService: { activeEncoding: string } } })._core;
    assert.deepEqual([coreService.isCursorHidden, coreMouseService.activeEncoding], [hidden, mouse], name);
  }
});
