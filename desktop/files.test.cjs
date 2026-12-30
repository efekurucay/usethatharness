const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { workspaceFiles } = require('./files.cjs');

async function fixture(t, shell, ask) {
  const folder = await fs.mkdtemp(join(tmpdir(), 'uth-files-'));
  const root = join(folder, 'project');
  await fs.mkdir(root);
  const files = workspaceFiles(root, folder, () => {}, shell, ask);
  t.after(async () => {
    files.close();
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 4 });
  });
  return { root, folder, request: files.request };
}

if (process.env.UTH_BENCH_FILES) test('100,000 files', async (t) => {
  const { root, request } = await fixture(t);
  const start = performance.now();
  for (let i = 0; i < 100000; i += 64)
    await Promise.all(Array.from({ length: Math.min(100000 - i, 64) }, (_, j) => fs.writeFile(join(root, 'item-' + (i + j)), '')));
  const ready = performance.now();
  const first = await request('list');
  const again = performance.now();
  await request('list');
  const end = performance.now();
  assert.equal(first.rows.length, 5000);
  assert(first.cut);
  execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'pipe' });
  const git = performance.now();
  const changes = await request('changes');
  const quick = performance.now();
  const names = await request('quick');
  const finish = performance.now();
  assert.equal(changes.changes.length, 100000);
  assert.equal(names.length, 100000);
  console.log({ creation: ready - start, first: again - ready, repeat: end - again, git: quick - git, quick: finish - quick });
});

test('paths, junctions and file operations', async (t) => {
  let approve = false, trashed;
  const { root, folder, request } = await fixture(t, { trashItem: (file) => { trashed = file; } }, () => approve);
  const name = 'öğe ı.txt';
  await request('create', { target: name });
  await request('duplicate', { name, target: 'copy' });
  await request('rename', { name: 'copy', target: 'renamed' });
  await request('mkdir', { target: 'nested' });
  await fs.symlink(folder, join(root, 'outside'), 'junction');
  await fs.symlink(join(root, 'nested'), join(root, 'alias'), 'junction');
  await request('create', { name: 'alias', target: 'note' });
  const item = await request('read', { name: 'alias/note' });
  await request('save', { name: 'alias/note', hash: item.hash, text: '✓' });
  assert.equal(await fs.readFile(join(root, 'nested/note'), 'utf8'), '✓');
  for (const bad of ['../file', '/abs', 'outside', '\\\\server\\share', '\\\\?\\C:\\file', '\\\\.\\NUL',
    'file:stream', 'C:foo', 'NUL.txt', '.git/config', 'node_modules/file', 'COM1', '.Git /config']) {
    await assert.rejects(request('list', { name: bad }));
    await assert.rejects(request('create', { name: bad, target: 'escape' }));
    await assert.rejects(request('save', { name: bad, text: '', hash: item.hash }));
  }
  await request('trash', { name });
  assert.equal(trashed, undefined);
  approve = true;
  await request('trash', { name });
  assert(trashed.endsWith(name));
  await assert.rejects(request('read', { cwd: 'nested', name: '../renamed' }));
});

test('encoding, disk conflicts, read only, write failure and drafts', async (t) => {
  const { root, request } = await fixture(t);
  const name = 'ş file';
  const file = join(root, name);
  for (const encoding of ['utf8', 'bom', 'le', 'be']) {
    for (const eol of ['\r\n', '\n', '\r']) {
      for (const final of ['', eol]) {
        function bytes(text) {
          const b = Buffer.from((encoding === 'utf8' ? '' : '\ufeff') + text + eol + 'ö' + final,
            ['be', 'le'].includes(encoding) ? 'utf16le' : 'utf8');
          return encoding === 'be' ? b.swap16() : b;
        }
        await fs.writeFile(file, bytes('a'));
        const item = await request('read', { name });
        await request('save', { name, hash: item.hash, text: item.text.replace('a', 'İ') });
        assert.deepEqual(await fs.readFile(file), bytes('İ'));
      }
    }
  }
  await fs.writeFile(file, 'first');
  const { hash } = await request('read', { name });
  const params = { name, hash, text: 'mine' };
  const open = fs.open;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    if (args[1] === 'wx') handle.sync = () => fs.writeFile(file, 'agent');
    return handle;
  });
  assert((await request('save', params)).conflict);
  assert((await request('save', params)).conflict);
  assert.equal(await fs.readFile(file, 'utf8'), 'agent');
  t.mock.restoreAll();
  await fs.writeFile(file, 'first');
  t.mock.method(fs, 'rename', async () => { throw Error('locked'); });
  await assert.rejects(request('save', params), /locked/);
  assert.deepEqual(await fs.readdir(root), [name]);
  assert.equal(await fs.readFile(file, 'utf8'), 'first');
  t.mock.restoreAll();
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    if (args[1] === 'wx') handle.writeFile = async () => { throw Error('ENOSPC'); };
    return handle;
  });
  await assert.rejects(request('save', params), /ENOSPC/);
  assert.equal(await fs.readFile(file, 'utf8'), 'first');
  assert.deepEqual(await fs.readdir(root), [name]);
  t.mock.restoreAll();
  await fs.chmod(file, 0o444);
  await assert.rejects(request('save', params), /permission/);
  await fs.chmod(file, 0o644);
  await request('draft', params);
  assert.equal((await request('restore'))[0].text, 'mine');
  await request('draft', { name });
  assert.deepEqual(await request('restore'), []);
});

test('bounded preview, invalid text, binary, images and indentation', async (t) => {
  const { root, request } = await fixture(t);
  const name = 'index.js';
  for (const data of [Buffer.from([255]), 'x\0y', 'a'.repeat(30000), 'a\n'.repeat(1048577)]) {
    await fs.writeFile(join(root, name), data);
    const item = await request('read', { name });
    assert(item.reason);
    if (item.size > 2 ** 21) assert.equal(item.text.length, 2 ** 21);
    await assert.rejects(request('save', { name, hash: item.hash, text: 'x' }));
  }
  await fs.writeFile(join(root, 'image.svg'), '<svg/>');
  assert.match((await request('read', { name: 'image.svg' })).image, /^data:image\/svg\+xml/);
  await fs.writeFile(join(root, name), '    text');
  assert.equal((await request('read', { name })).indent.size, 4);
  await fs.writeFile(join(root, '.editorconfig'), '[*.js]\nindent_style = tab\nindent_size = 3');
  assert.deepEqual((await request('read', { name })).indent, { style: 'tab', size: 3 });
});

test('repository roots, ignored files, untracked, staged, deleted and branch base', async (t) => {
  const { root, request } = await fixture(t);
  for (const repo of ['one', 'iki ş']) {
    const cwd = join(root, repo);
    await fs.mkdir(cwd);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: 'pipe' });
    git('init', '-b', 'main');
    for (const file of ['a', 'b', 'c']) await fs.writeFile(join(cwd, file), 'one\n');
    git('add', '.');
    git('commit', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    git('switch', '-c', 'topic');
    await fs.writeFile(join(cwd, 'c'), 'two\n');
    git('commit', '-am', 'on branch');
    await fs.writeFile(join(cwd, 'a'), 'changed\n');
    await fs.unlink(join(cwd, 'b'));
    await fs.writeFile(join(cwd, 'new file'), 'added');
    git('add', 'new file');
    await fs.writeFile(join(cwd, '.gitignore'), 'ignored\n');
    await fs.writeFile(join(cwd, 'ignored'), 'ignored');
    await fs.writeFile(join(cwd, 'ö ü'), 'untracked');
    git('config', 'core.fsmonitor', 'bad');
    git('config', 'diff.external', 'bad');
    await fs.writeFile(join(cwd, '.git', 'info', 'attributes'), 'a filter=test diff=test\n');
    git('config', 'filter.test.clean', 'bad');
    git('config', 'filter.test.required', 'true');
    git('config', 'diff.test.textconv', 'bad');
    const list = await request('list', { name: repo });
    assert(list.rows.find((r) => r.name === 'ignored').ignored);
    assert(!list.rows.some((r) => r.name === '.git'));
    const quick = await request('quick', { repo });
    assert(quick.includes('ö ü') && !quick.includes('ignored'));
    const { changes, branch } = await request('changes', { repo });
    assert.equal(branch, 'topic');
    assert.deepEqual(Object.fromEntries(changes.map((r) => [r.name, r.state])),
      { a: 'M', b: 'D', 'new file': 'A', 'ö ü': 'U', '.gitignore': 'U' });
    assert.equal(changes.find((r) => r.name === 'a').del, '1');
    const since = await request('changes', { repo, since: true });
    assert(since.changes.some((r) => r.name === 'c'));
    assert.equal(await request('base', { repo, name: 'c', base: since.base }), 'one\n');
  }
  assert.deepEqual(await request('repos'), ['iki ş', 'one']);
});
