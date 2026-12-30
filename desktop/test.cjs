const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

if (require.main === module) run();

function run() {
  // Windows keeps Chromium profile files locked until Electron exits.
  const root = mkdtempSync(join(tmpdir(), 'uth-demo-'));
  try {
    for (const mode of process.env.UTH_TEST_LAYOUT === '1' ? ['layout', 'restore'] : ['plain']) {
      const result = spawnSync(require('electron'), [join(__dirname, 'smoke.cjs'), root], {
        env: { ...process.env, UTH_TEST_MODE: mode },
        stdio: 'inherit',
        timeout: 90000,
      });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      if (process.exitCode) break;
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }
}

module.exports = async function checkRows({ root, js, until, wc, active, menu, hosted }) {
  const assert = require('node:assert/strict');
  const reload = "document.querySelector('#views details > button').click()";
  const file = join(root, 'rows.json');
  const first = "document.querySelector('#views article .title')";
  const needs = "document.querySelector('#views article .needs')?.textContent";
  await until(() => js(needs + " === 'Review <output>'"));
  await js(first + '.click()');
  await until(() => js("document.querySelector('#overview h1')?.textContent === 'Created'"));
  assert.equal(await js("document.querySelector('#overview .needs').textContent"), 'Review <output>');
  assert.deepEqual(await js("[...document.querySelectorAll('.start button')].map((b) => b.textContent)"), ['Run', 'Shell']);
  assert.deepEqual(await menu(first), ['Run', 'New shell', 'separator', 'Open folder', 'Copy Key:  TV-1', 'Copy Link:  https://example.com/TV-1']);
  await menu(first, 'Run');
  await until(active);
  const shown = "[...document.querySelectorAll('.tab-button')].filter((tab) => !tab.hidden).length";
  assert.equal(await js(shown), 2, 'a row shows its overview and its own terminals');
  await js("document.querySelector('#views article[data-id=\"1\"] .title').click()");
  await until(() => js("!document.getElementById('overview').hidden && document.querySelector('#overview h1').textContent === 'Build 1'"));
  assert.equal(await js(shown), 1);
  await js(first + '.click()');
  await until(active);
  await until(() => js("document.getElementById('overview').hidden && document.querySelector('#views article').hasAttribute('aria-current')"));
  if (hosted) {
    // A shell beside it starts in the folder of the row. Closing one that rests asks nothing, one that works is asked about.
    await menu(first, 'New shell');
    const line = "import('./renderer.js').then(({ term: t }) => { const b = t?.buffer.active; return b ? b.getLine(b.baseY + b.cursorY).translateToString(true) : '' })";
    await until(async () => /app folder> *$/.test(await js(line)));
    // One that ends out of sight takes nobody back to it.
    await js("import('./panes.js').then((m) => workspace.input(m.active.id, 'Start-Sleep 1; exit\\r'))");
    await js("document.getElementById('home').click()");
    await until(async () => (await js("import('./panes.js').then((m) => [...m.sessionPanes()].filter((p) => p.context).length)")) === 1);
    assert.equal(await js("[...document.querySelectorAll('.tab-button[data-name]:not([hidden])')].some((tab) => tab.textContent === 'Run')"), false);
    await js(first + '.click()');
    await until(active);
    await menu(first, 'New shell');
    await until(async () => /app folder> *$/.test(await js(line)));
    const close = (n) => js(`document.querySelectorAll('.tab-button:not([hidden]) .close')[${n}].click()`);
    await close(1);
    await until(async () => (await js(shown)) === 2);
    assert.equal(await js("document.getElementById('ask').open"), false);
    await close(0);
    await until(() => js("document.getElementById('ask').open"));
    await js("document.querySelector('#ask button').click()");
    assert.equal(await js(shown), 2);
    await close(0);
    await until(() => js("document.getElementById('ask').open"));
    await js("document.querySelector('#ask form').requestSubmit()");
    await until(() => js("!document.getElementById('overview').hidden"));
    assert.equal(await js("workspace.list().then(({ sessions }) => sessions.filter((s) => s.rowId).length)"), 0);
    await js("document.querySelector('.start button').click()");
    await until(active);
  }
  // A tool of the project is a place of its own, without the lists beside it.
  const tool = "document.querySelector('#places .place')";
  await until(() => js(tool + ".dataset.state === 'blocked'"));
  assert.equal(await js("document.querySelectorAll('#views details').length"), 2);
  await js(tool + '.click()');
  await until(() => js("document.body.classList.contains('paged')"));
  assert.equal(await js("document.querySelector('aside').offsetWidth"), 0);
  assert(await js(tool + ".hasAttribute('aria-current')"));
  await js("document.getElementById('lists').click()");
  await until(() => js("!document.body.classList.contains('paged') && document.querySelector('#views article').hasAttribute('aria-current')"));
  await until(active);
  const before = await js(`import('./renderer.js').then(({term}) => {
    term.focus();
    window.inputBefore = document.activeElement;
    const rail = document.querySelector('#rail .scroll');
    rail.scrollTop = 120;
    return rail.scrollTop;
  })`);
  assert(before > 0);
  writeFileSync(file, 'invalid');
  await js(reload);
  await until(() => js("!!document.querySelector('#views details > p:not([hidden])')"));
  assert(await js("document.querySelector('#views strong').textContent === 'Created' && !!document.querySelector('#views .needs')"));
  const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: 'Build ' + i }));
  rows.unshift({ id: 'TV-1', title: 'Reviewed' });
  writeFileSync(file, JSON.stringify({ rows }));
  const reads = () => readFileSync(join(root, 'reads')).length;
  const count = reads();
  await js(`Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    window.clock = Date.now; Date.now = () => clock() + 31000;
    window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus'))`);
  await until(() => js("document.querySelector('#views strong').textContent === 'Reviewed' && !document.querySelector('#views .needs')"));
  await js('Date.now = clock; delete document.hidden');
  assert.equal(reads(), count + 1);
  assert(await js("document.querySelector('#views details').open && document.querySelector('#views details > p').hidden"));
  assert.equal(await js("document.querySelector('#views [aria-current] strong').textContent"), 'Reviewed');
  assert.equal(await js("document.querySelector('#rail .scroll').scrollTop"), before);
  assert(await js("inputBefore === document.activeElement && inputBefore.closest('#terminal') !== null"));
  const more = join(root, 'more.json');
  writeFileSync(more, JSON.stringify({ rows: [{ id: 'other', title: 'More', needs: 'Read' }] }));
  await js("document.querySelector('#views details:last-child summary').click()");
  await until(() => js("document.querySelector('#views details:last-child div').textContent === 'Loading…'"));
  await until(() => js("document.querySelector('#views details:last-child .needs')?.textContent === 'Read'"));
  writeFileSync(more, JSON.stringify({ rows: [] }));
  await js(`Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange')); delete document.hidden`);
  await until(() => js("document.querySelector('#views details:last-child div').textContent === 'None yet' && !document.querySelector('#views .needs')"));
  console.log('Row menu, closing, failed reload, focus, scroll and recovery PASS');
};
