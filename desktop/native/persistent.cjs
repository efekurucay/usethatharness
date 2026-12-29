const { execFileSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const cwd = mkdtempSync(join(tmpdir(), 'uth-persistent-'));
const env = { ...process.env, UTH_HOME: join(cwd, 'home'), UTH_NATIVE_SMOKE: '1' };
const run = (binary, args) => execFileSync(binary, args, { env, cwd, timeout: 20000, encoding: 'utf8' });
const cli = (...args) => run(env.UTH_WORKSPACE_CLI || 'uth', ['--json', 'workspace', ...args]);
try {
  writeFileSync(
    join(cwd, 'uth.workspace.json'),
    JSON.stringify({
      $layouts: { dev: [{ place: 'tab', action: 'persistent' }] },
      persistent: { description: 'Persistence fixture', argv: [process.execPath, 'fixture.cjs'] },
    }),
  );
  writeFileSync(
    join(cwd, 'fixture.cjs'),
    `
    require('node:fs').appendFileSync('starts',process.pid+'\\n');
    process.stdin.setRawMode(true);
    console.log('PERSIST_READY');
    process.stdin.on('data', b => {if (b.toString()==='a') console.log('FIRST_WINDOW'); if (b.toString()==='b') console.log('RECONNECTED')});
  `,
  );
  const preview = () => JSON.parse(cli('plan', 'dev', '--persistent')).panes;
  assert.equal(preview()[0].action, 'persistent');
  for (const [layout, session] of [
    ['dev', ''],
    ['', 'persistent'],
  ]) {
    const output = run(join(__dirname, 'target/release/uth-native'), ['', layout, '', session, 'tmux']);
    assert.match(output, /\["done",true\]/, output);
    assert.deepEqual(JSON.parse(cli('status')).terminals, ['persistent']);
    assert.deepEqual(preview(), [{ place: 'tab', attach: 'persistent' }]);
    assert.match(readFileSync(join(cwd, 'starts'), 'utf8'), /^\d+\n$/);
  }
  assert.match(cli('read', 'persistent'), /RECONNECTED/);
  console.log('Native tmux detach, reconnect and single launch PASS');
} finally {
  try {
    if (JSON.parse(cli('status')).terminals.includes('persistent')) cli('stop', 'persistent');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
