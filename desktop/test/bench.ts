import { execFileSync, fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import path from 'node:path';

import { Client } from '../client/client.ts';
import { NODE_FLAGS } from '../client/launch.ts';
import type { About } from '../host/session.ts';
import { PERSON } from '../host/wire.ts';
import { addressOf, Drawn, folder, open, script, sleep, until } from './helpers.ts';

/**
 * The limits of the terminal host: `node test/bench.ts [rounds] [heavy command…]`. Each is measured in
 * a host of its own process, and the worst round counts.
 */
const [rounds = '3', ...heavy] = process.argv.slice(2);
const worst = new Map<string, [number, number]>();
const mark = (name: string, value: number, limit: number): void => {
  worst.set(name, [Math.max(value, worst.get(name)?.[0] ?? -Infinity), limit]);
};
const p95 = (all: number[]): number => all.toSorted((a, b) => a - b)[Math.floor(all.length * 0.95)]!;

interface Usage { privateMb: number; handles: number; threads: number }
const usage = (pid: number): Usage => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${pid}; "$($p.PrivateMemorySize64) $($p.HandleCount) $($p.Threads.Count)"`], { encoding: 'utf8' }).trim().split(' ').map(Number);
  return { privateMb: out[0]! / 1e6, handles: out[1]!, threads: out[2]! };
};

const echo = script('b-echo', "process.stdin.setRawMode(true); process.stdout.write('R'); process.stdin.on('data', (d) => process.stdout.write(d));");
const busy = script('b-busy', "let n = 0; setInterval(() => { let s = ''; for (let i = 0; i < 40; i++) s += '\\x1b[3' + (n++ % 8) + 'mworking on it ' + n + ' ' + '='.repeat(60) + '\\r\\n'; process.stdout.write(s); }, 5);");
const twenty = script('b-20mb', "const c = ('z'.repeat(98) + '\\r\\n').repeat(2000); let n = 0; (function f() { if (n++ === 100) { process.stdout.write('OVER'); return setInterval(() => {}, 1000); } process.stdout.write(c, f); })();");
const full = script('b-full', "let s = ''; for (let i = 0; i < 6000; i++) s += '\\x1b[3' + (i % 8) + 'm' + String(i).padEnd(20) + '\\x1b[0m' + 'some words of output '.repeat(5) + '\\r\\n'; process.stdout.write(s + 'FULL'); setInterval(() => {}, 1000);");
const brief = script('b-brief', "console.log('bye');");

/** Drawn as it comes, without keeping it: the time of the host is measured, not that of a screen here. */
class Sink {
  got = 0;
  tail = '';
  code: number | undefined;
  heard: (() => void) | undefined;
  screen = {
    resize() {},
    write: (text: string, done?: () => void): void => {
      this.got += text.length;
      this.tail = (this.tail + text).slice(-200);
      done?.();
      if (text !== '') this.heard?.();
    },
  };
  ended(code: number): void {
    this.code = code;
  }
}

async function echoes(client: Client, count: number): Promise<number> {
  const id = await open(client, echo);
  const sink = new Sink();
  await client.show(id, sink);
  await until(() => client.ready(id) && sink.tail.includes('R'), 'the echo program');
  await sleep(300);
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const began = performance.now();
    const heard = new Promise<void>((resolve) => { sink.heard = resolve; });
    void client.type(id, 'k');
    await heard;
    times.push(performance.now() - began);
    await sleep(8);
  }
  await client.ask({ ask: 'close', id });
  return p95(times);
}

for (let round = 0; round < Number(rounds); round++) {
  const address = addressOf(`bench-${round}`);
  const key = randomBytes(32).toString('hex');
  const child = fork(path.join(import.meta.dirname, 'host-process.ts'), [address, key], { execArgv: NODE_FLAGS });
  await once(child, 'message');
  interface Memory { rss: number; held: number }
  const memory = async (collect = false): Promise<Memory> => {
    child.send(collect ? 'collect' : 'memory');
    return (await once(child, 'message'))[0] as Memory;
  };
  const client = new Client({ address, who: PERSON, key });
  await client.connect();
  const close = async (ids: number[]): Promise<void> => { await Promise.all(ids.map((id) => client.ask({ ask: 'close', id }))); };

  mark('key to echo, idle, p95 ms', await echoes(client, 200), 10);

  const noisy = await open(client, busy);
  const noise = new Sink();
  await client.show(noisy, noise);
  mark('key to echo, beside a busy terminal, p95 ms', await echoes(client, 200), 20);
  await close([noisy]);

  const big = await open(client, twenty, { cols: 120 });
  const all = new Sink();
  const began = performance.now();
  await client.show(big, all);
  await until(() => all.tail.includes('OVER'), 'the end of 20 MB', 60_000);
  mark('20 MB of output, s', (performance.now() - began) / 1000, 3);
  mark('20 MB of output, characters lost', Math.max(0, 20_000_000 - all.got), 0);
  await close([big]);
  await sleep(3000);

  // A leak is what is still held after a collection, or a size that goes on growing. The size alone is
  // no sign of one: memory that was freed is kept for the next use.
  const before = await memory(true);
  const sizes: number[] = [];
  for (let batch = 0; batch < 4; batch++) {
    const ids: number[] = [];
    for (let i = 0; i < 20; i++) ids.push(await open(client, full, { cols: 160, rows: 45 }));
    for (const id of ids) await until(async () => (await client.ask<string>({ ask: 'read', id, lines: 1 })).includes('FULL'), 'a full terminal', 30_000);
    mark('host with 20 full terminals, MB', (await memory()).rss, 800);
    for (const id of ids.slice(0, 5)) {
      const drawn = new Drawn();
      const from = performance.now();
      await client.show(id, drawn);
      await until(() => client.ready(id), 'the picture');
      mark('look again at 5,000 lines, drawn, ms', performance.now() - from, 200);
    }
    const from = performance.now();
    await close(ids);
    mark('close 20 terminals, ms', performance.now() - from, 2000);
    await sleep(3000);
    mark('host after closing them, MB', (await memory()).rss, 300);
    const { rss, held } = await memory(true);
    mark('still held after closing them, MB', held - before.held, 10);
    sizes.push(rss);
  }
  // Told, not judged: what the system leaves with the process differs from run to run.
  mark('growth of the host with every 20 more, MB', (sizes[3]! - sizes[1]!) / 2, Infinity);

  // Programs that end by themselves.
  const exits = async (count: number): Promise<void> => {
    for (let done = 0; done < count; done += 5) {
      await Promise.all(Array.from({ length: 5 }, async () => {
        const id = await open(client, brief);
        await until(async () => (await client.ask<About[]>({ ask: 'list' })).find((one) => one.id === id)?.code === 0, 'its end');
        await close([id]);
      }));
    }
    await sleep(1500);
  };
  await exits(20);
  const early = usage(child.pid!);
  await exits(40);
  const after = usage(child.pid!);
  mark('40 programs that ended, threads left', after.threads - early.threads, 4);
  mark('40 programs that ended, MB left', after.privateMb - early.privateMb, 50);
  mark('40 programs that ended, handles left', after.handles - early.handles, 20);

  if (heavy.length > 0) {
    const five = await Promise.all(Array.from({ length: 5 }, () => open(client, busy)));
    for (const id of five) await client.show(id, new Sink());
    // In a terminal too, whose end is the end of all it started.
    const work = await open(client, heavy.slice(1), { file: heavy[0]! });
    await sleep(1000);
    mark('key to echo, five busy terminals and builds, p95 ms', await echoes(client, 300), 50);
    const about = (await client.ask<About[]>({ ask: 'list' })).find((one) => one.id === work);
    if (about?.code !== null) throw new Error(`the heavy command ended (${about?.code}) before the measurement did`);
    await close([work]);
    await close(five);
  }
  client.close();
  child.disconnect();
  await once(child, 'exit');
}
let missed = false;
for (const [name, [value, limit]] of worst) {
  const good = value <= limit;
  missed ||= !good;
  console.log(`${good ? 'pass' : 'MISS'}  ${name}: ${value.toFixed(1)} (limit ${limit})`);
}
process.exitCode = missed ? 1 : 0;
