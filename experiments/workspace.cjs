// Node 22, loopback only. The generated project can run without UTH.
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');

const host = '127.0.0.1';
async function reserve() {
  const server = createServer((_, res) => res.end('unrelated listener'));
  server.listen(0, host);
  await once(server, 'listening');
  return server;
}

async function run() {
  const mode = process.argv[2];
  if (mode === 'serve') {
    const name = basename(process.cwd());
    const { ready } = JSON.parse(readFileSync('../uth.workspace.json', 'utf8'))[name];
    const server = createServer((_, res) => res.end(ready.contains + ' ' + process.pid));
    server.listen(Number(new URL(ready.url).port), host);
    await once(server, 'listening');
    console.log(ready.url);
    return;
  }
  if (mode === 'fail') {
    console.error('Intentional test failure');
    process.exitCode = 7;
    return;
  }
  assert(['create', 'check'].includes(mode), 'Use node experiments/workspace.cjs create or check');
  const root = mkdtempSync(join(tmpdir(), 'uth comparison '));
  const listeners = [];
  const children = [];
  try {
    const manifest = {
      $layouts: {
        dev: [
          { place: 'tab', action: 'api' },
          { place: 'right', action: 'web' },
        ],
      },
      $panels: [{ title: 'Services', actions: ['api', 'web'] }],
      test: { description: 'Intentional failure (exit 7)', argv: ['node', 'fixture.cjs', 'fail'] },
    };
    for (const name of ['api', 'web']) {
      const listener = await reserve();
      listeners.push(listener);
      mkdirSync(join(root, name));
      manifest[name] = {
        description: 'Serve the ' + name + ' marker',
        cwd: name,
        argv: ['node', '../fixture.cjs', 'serve'],
        ready: {
          url: 'http://' + host + ':' + listener.address().port + '/',
          contains: name + '-' + randomUUID(),
        },
      };
    }
    copyFileSync(__filename, join(root, 'fixture.cjs'));
    writeFileSync(join(root, 'uth.workspace.json'), JSON.stringify(manifest, null, 2) + '\n');
    if (mode === 'create') {
      console.log(JSON.stringify({ root, preview: manifest.web.ready.url }, null, 2));
      return;
    }
    const cli = (expected, ...args) =>
      new Promise((resolve, reject) => {
        execFile(
          process.env.UTH_WORKSPACE_CLI || 'uth',
          ['--json', 'workspace', ...args],
          {
            cwd: root,
            env: { ...process.env, UTH_HOME: join(root, '.uth') },
            encoding: 'utf8',
            timeout: 10000,
          },
          (error, stdout, stderr) => {
            if ((error?.code ?? 0) !== expected || error?.killed)
              return reject(error || Error('Expected exit ' + expected));
            if (args[0] === 'run' && args[1] === 'api' && !stderr.includes('EADDRINUSE'))
              return reject(Error(stderr));
            resolve(stdout);
          },
        );
      });
    const plan = JSON.parse(await cli(0, 'plan', 'dev'));
    assert.deepEqual(
      plan.panes.map((p) => p.cwd),
      ['api', 'web'],
    );
    assert.equal(JSON.parse(await cli(1, 'verify', 'api')).reason, 'marker_missing');
    await cli(1, 'run', 'api');
    assert.equal(await (await fetch(manifest.api.ready.url)).text(), 'unrelated listener');
    for (const pane of plan.panes) {
      const listener = listeners.shift();
      await new Promise((resolve) => listener.close(resolve));
      const [exe, ...args] = pane.argv;
      children.push(spawn(exe, args, { cwd: join(root, pane.cwd), stdio: 'ignore' }));
    }
    assert.equal(JSON.parse(await cli(0, 'verify', '--layout', 'dev', '--wait', '5')).ready, true);
    await cli(7, 'run', 'test');
    for (const [i, pane] of plan.panes.entries()) {
      const body = await (await fetch(pane.ready.url)).text();
      assert.equal(body, pane.ready.contains + ' ' + children[i].pid);
    }
    console.log(
      'PASS: distinct directories, port conflict, marker rejection, recovery, exit 7 and unchanged service PIDs',
    );
  } finally {
    for (const listener of listeners) listener.close();
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const closed = once(child, 'close');
        child.kill();
        await closed;
      }),
    );
    if (mode === 'check') rmSync(root, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
