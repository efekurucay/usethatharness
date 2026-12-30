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

module.exports = async function checkNeeds({ root, js, until, wc, active }) {
  const assert = require('node:assert/strict');
  const reload = "document.querySelector('#views details > button').click()";
  const file = join(root, 'rows.json');
  await until(() => js("document.querySelector('#attention article small')?.textContent === 'Review <output>'"));
  assert.equal(await js("document.querySelector('#attention article strong').textContent"), 'Created');
  assert.equal(await js("document.querySelector('#attention article button + button').textContent"), 'Run');
  await js("document.querySelector('#attention article button + button').click()");
  await until(active);
  const shown = "[...document.querySelectorAll('.tab-button')].filter((tab) => !tab.hidden).length";
  assert.equal(await js(shown), 1, 'a row shows only its own terminals');
  await js("document.querySelector('#views article[data-id=\"1\"] .title').click()");
  await until(() => js("!document.getElementById('empty').hidden && document.querySelector('#empty h1').textContent === 'Build 1'"));
  assert.equal(await js(shown), 0);
  await js("document.querySelector('#views article .title').click()");
  await until(active);
  await until(() => js("document.getElementById('empty').hidden && document.querySelector('#views article').hasAttribute('aria-current')"));
  const before = await js(`import('./renderer.js').then(({term}) => {
    term.focus();
    window.inputBefore = document.activeElement;
    const rail = document.querySelector('#rail .scroll');
    rail.scrollTop = 120;
    return rail.scrollTop;
  })`);
  assert(before > 0);
  wc.send('workspace-event', { type: 'session', name: 'watch', state: 'blocked' });
  await until(() => js("document.querySelector('#attention h3')?.textContent === 'Needs you (2)'"));
  writeFileSync(file, 'invalid');
  await js(reload);
  await until(() => js("!!document.querySelector('#views details > p:not([hidden])')"));
  assert(await js("document.querySelector('#views strong').textContent === 'Created' && !!document.querySelector('#attention article')"));
  const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: 'Build ' + i }));
  rows.unshift({ id: 'TV-1', title: 'Reviewed' });
  writeFileSync(file, JSON.stringify({ rows }));
  const reads = () => readFileSync(join(root, 'reads')).length;
  const count = reads();
  await js(`Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    window.clock = Date.now; Date.now = () => clock() + 31000;
    window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus'))`);
  await until(() => js("document.querySelector('#views strong').textContent === 'Reviewed' && !document.querySelector('#attention article')"));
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
  await until(() => js("document.querySelector('#attention article small')?.textContent === 'Read'"));
  assert.equal(await js("document.querySelectorAll('#attention article button').length"), 1);
  await js("document.querySelector('#views details:last-child').open = false");
  writeFileSync(more, JSON.stringify({ rows: [] }));
  await js(`Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange')); delete document.hidden`);
  await until(() => js("document.querySelector('#views details:last-child div').textContent === 'No items' && !document.querySelector('#attention article')"));
  console.log('Needs you action, failed reload, focus, scroll and recovery PASS');
};
