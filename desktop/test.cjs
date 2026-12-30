const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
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
  await until(() => js("document.querySelector('#views details:last-child .rows').textContent === 'Loading…'"));
  await until(() => js("document.querySelector('#views details:last-child .needs')?.textContent === 'Read'"));
  writeFileSync(more, JSON.stringify({ rows: [] }));
  await js(`Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange')); delete document.hidden`);
  await until(() => js("document.querySelector('#views details:last-child .rows').innerText === 'None yet' && !document.querySelector('#views .needs')"));
  console.log('Row menu, closing, failed reload, focus, scroll and recovery PASS');
};

module.exports.filters = async function ({ root, js, until, wc }) {
  const assert = require('node:assert/strict');
  const scope = "document.querySelector('#views details:last-child')";
  const run = (code) => js(`((view) => {
    const get = (q) => view.querySelector(q), all = (q) => [...view.querySelectorAll(q)];
    const input = get('.filters input'), toggle = get('.filter');
    const ids = () => all('article:not([hidden])').map(a => a.dataset.id);
    ${code}
  })(${scope})`);
  const load = async (rows) => {
    writeFileSync(join(root, 'more.json'), JSON.stringify({ rows }));
    await run("get('button[title=\"Refresh More\"]').click()");
    await until(() => run("return !get('button[title=\"Refresh More\"]').disabled && all('article').length === " + rows.length));
  };
  const type = (text) => run(`input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input')); return ids()`);
  const key = (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers });
  };
  const rows = Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: 'Task ' + i }));
  await load(rows.slice(0, 8));
  assert(await run('return toggle.hidden'));
  await load(rows);
  assert(await run('return !toggle.hidden && !get(".fold")'));
  const tags = [{ title: 'Stage', text: 'Ready' }, { title: 'Area', text: 'Web' }];
  const grouped = [
    { id: 'a', group: 'First', title: 'İzmir ' + 'words '.repeat(20), tags },
    { id: 'b', group: 'Second', title: 'Check', needs: 'Read', tags: [tags[0]] },
    { id: 'c', group: 'First', title: 'Later', needs: 'Act', tags: [{ title: 'Stage', text: 'Open' }] },
    { id: 'd', parent: 'c', title: 'Child', detail: 'IŞIK' },
    { id: 'e', parent: 'missing', title: 'Orphan' },
    { id: 'f', parent: 'g', title: 'Left' },
    { id: 'g', parent: 'f', title: 'Right' },
  ];
  await load(grouped);
  assert.deepEqual(await run('return ids()'), ['e', 'f', 'g', 'c', 'd', 'a', 'b']);
  assert(await run(`return !toggle.hidden && get('.fold').textContent === 'First3' &&
    get('[data-id=d]').offsetLeft > get('[data-id=c]').offsetLeft &&
    all('article').filter(a => a.style.marginLeft).length === 1`));
  assert.equal(await run(`const title = get('[data-id=a] strong');
    return Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight))`), 2);
  await run("get('[data-id=d] button').click()");
  await until(() => js("document.querySelector('#overview h1')?.textContent === 'Child'"));
  await run('toggle.focus()');
  key('Space');
  await until(() => run("return toggle.ariaExpanded === 'true' && document.activeElement === input"));
  for (const text of ['izmir', 'İZMİR', 'ızmır']) assert.deepEqual(await type(text), ['a']);
  assert.deepEqual(await type('işik'), ['d']);
  assert.deepEqual(await type('FIRST'), ['c', 'd', 'a']);
  assert.deepEqual(await type('stage'), ['c', 'a', 'b']);
  assert.deepEqual(await type('ready'), ['a', 'b']);
  assert(await js("!document.querySelector('#overview').hidden && document.querySelector('#overview h1').textContent === 'Child'"));
  key('Escape');
  await until(() => run("return !input.value && !input.closest('.filters').hidden"));
  key('Escape');
  await until(() => run("return toggle.ariaExpanded === 'false' && document.activeElement === toggle"));
  await run("toggle.click(); get('.facets button').click()");
  assert(await run(`return get('.values').matches(':popover-open') && get('.values label').textContent === 'Ready2'`));
  await run("get('.values input').focus()");
  await load([...grouped, { id: 'h', title: 'Another', tags }]);
  assert(await run(`return get('.values label').textContent === 'Ready3' &&
    get('.values input') === document.activeElement && get('.facets button').ariaExpanded === 'true'`));
  await load(grouped);
  await run("get('.values input').click(); get('.values').hidePopover()");
  assert.equal(await run("return get('summary span').textContent"), '2 of 7');
  assert.deepEqual(await run("all('.values input')[1].click(); return ids()"), ['c', 'a', 'b']);
  assert.deepEqual(await run("all('.values input')[2].click(); return ids()"), ['a']);
  assert.deepEqual(await run("get('.chips button').click(); return ids()"), []);
  assert(await run("return get('.rows p').innerText.includes('Nothing matches')"));
  await run("get('.rows p button').click(); get('.fold').click()");
  assert(await run("return get('.fold').textContent.includes('1 waiting') && ids().length === 4"));
  await run("get('.values input').click(); input.focus()");
  await type('ready');
  await load(grouped);
  assert(await run("return document.activeElement === input && input.value === 'ready' && ids().join() === 'b'"));
  key('P', [process.platform === 'darwin' ? 'meta' : 'control', 'shift']);
  await until(() => js("document.activeElement.id === 'query'"));
  await js(`{const q=document.getElementById('query'); q.value='Later'; q.dispatchEvent(new Event('input'));
    document.querySelector('#matches button').click()}`);
  await until(() => js("document.querySelector('#overview h1')?.textContent === 'Later'"));
  console.log('Groups, cycles, filtering, keyboard, refresh and hidden row search PASS');
};

module.exports.confirmation = async function ({ root, js, until, wc }) {
  const assert = require('node:assert/strict');
  const applied = join(root, 'applied');
  const answer = (value) => writeFileSync(join(root, 'answer'), value);
  const dialog = "document.getElementById('ask')";
  const buttons = "[...document.querySelectorAll('#ask button')].map(b => b.textContent)";
  const start = "document.querySelector('#panels [data-name=apply] button').click()";
  const cancel = "document.querySelector('#ask button').click()";
  const submit = "document.querySelector('#ask form').requestSubmit()";
  const ready = () => until(() => js(buttons + ".includes('Apply changes')"));
  answer('slow');
  assert(await js(start + "; " + dialog + ".open && " + dialog + ".textContent.includes('Checking…')"));
  await js(submit + '; ' + cancel);
  await until(() => existsSync(join(root, 'checking')));
  answer('blocked');
  await js(start);
  await until(() => js(buttons + ".includes('Close')"));
  await until(() => existsSync(join(root, 'answered')));
  await js("new Promise(resolve => setTimeout(resolve, 100))");
  assert.deepEqual(await js(buttons), ['Close']);
  assert(await js(dialog + ".textContent.includes('Not ready')"));
  await js(cancel);
  answer('ready');
  await js(`document.getElementById('commands').click();
    {const q=document.getElementById('query');q.value='Review row';q.dispatchEvent(new Event('input'))}
    document.querySelector('#matches button').click()`);
  await ready();
  assert(await js(dialog + ".textContent.includes('item=1') && !document.querySelector('#ask b')"));
  await js(cancel);
  await js(start);
  await ready();
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await until(() => js('!' + dialog + '.open'));
  for (const mode of ['bad', 'fail']) {
    answer(mode);
    await js(start);
    await until(() => js(buttons + ".includes('Close')"));
    assert.deepEqual(await js(buttons), ['Close']);
    const message = await js(dialog + '.textContent');
    assert(message.includes('Could not check'));
    assert(!message.includes('private'));
    await js(submit + '; ' + cancel);
  }
  assert(!existsSync(applied));
  answer('error');
  await js(start);
  await ready();
  await js(submit);
  await until(() => js("!!document.querySelector('.focused .cover')"));
  await until(() => js("document.querySelector('.focused .ended')?.textContent.includes('code 7')"));
  assert(!await js("!!document.querySelector('.focused .cover')"));
  answer('ready');
  await js("document.querySelector('.focused .ended button').click()");
  await ready();
  assert.equal(readFileSync(applied, 'utf8'), 'x');
  const reads = () => readFileSync(join(root, 'reads')).length;
  const before = reads();
  await js(submit);
  await until(() => js("!!document.querySelector('.focused .cover')"));
  await until(() => js("!document.querySelector('.tab-button[data-name=apply]')"));
  await until(() => reads() > before);
  assert.equal(readFileSync(applied, 'utf8'), 'xx');
  console.log('Confirmation, cancellation, refusal, failure and retry PASS');
};
