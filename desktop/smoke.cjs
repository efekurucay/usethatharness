const { app, nativeImage, BrowserWindow, Menu, dialog } = require('electron');
const { mkdirSync, realpathSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const assert = require('node:assert/strict');
process.on('uncaughtException', (error) => {
  console.error(error);
  finish(1);
});
const { allowed } = require('./browser.cjs');
const root = process.argv[2];
assert(root, 'Run npm test to provide a disposable workspace');
app.setPath('userData', root);
process.env.UTH_HOME = join(root, 'data');
process.env.UTH_TEST_IDLE = '300';
const call = (...args) =>
  execFileSync(process.env.UTH_WORKSPACE_CLI || 'uth', ['workspace', ...args], { cwd: root, stdio: 'pipe' });
let probes = 0;
const server = createServer((req, res) => {
  if (req.url === '/health' && ++probes === 1) res.statusCode = 503;
  res.end('Preview ready');
});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await delay(25);
  }
  throw Error('Timed out: ' + fn);
}
const restoring = process.env.UTH_TEST_MODE === 'restore';
const recovering = process.env.UTH_TEST_MODE === 'recover';
const preset = process.env.UTH_TEST_LAYOUT === '1';
const direct = process.platform === 'win32' || process.env.UTH_DIRECT_PTY === '1';
const hosted = process.platform === 'win32' && process.env.UTH_DIRECT_PTY !== '1';
if (process.platform !== 'win32') process.env.SHELL = '/bin/sh';
let approve = false;
dialog.showMessageBoxSync = () => (approve ? 1 : 0);
let win, rowSession, offered, choice, offeredPoint;
async function run() {
  if (recovering) {
    app.on('window-all-closed', () => {});
    dialog.showMessageBox = async () => ({ response: 2 });
    win = require('./main.cjs').createWorkspace(root);
    const js = (code) => win.webContents.executeJavaScript(code);
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    await until(() => js("document.querySelector('.tab-button.current.dirty')?.dataset.name==='index.ts'"));
    assert.equal(await js("document.querySelector('.focused .cm-content').innerText.trim()"), 'before crash');
    assert.equal(await js("document.querySelector('#files').hidden"), false);
    assert.equal(await js(`document.querySelectorAll('.tab-button[data-name="search.ts"]').length`), 1);
    assert.equal(await js(`document.querySelectorAll('.tab-button[data-name="index.ts"]').length`), 1);
    const closed = new Promise((resolve) => win.once('closed', resolve));
    win.close();
    await closed;
    assert.equal(readFileSync(join(root, 'example', 'index.ts'), 'utf8'), 'before crash');
    console.log('Recovered after renderer termination and saved on close PASS');
    return;
  }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  if (!restoring) writeFileSync(join(root, 'appearance.json'), '{bad');
  const program = require('./fixture.cjs')(url);
  const brand = { title: 'Örnek <studio>', icon: 'app folder/logo.png' };
  mkdirSync(join(root, 'app folder'), { recursive: true });
  writeFileSync(
    join(root, 'app folder', 'fixture.cjs'),
    "require('node:fs').appendFileSync('runs','x');\n" + program,
  );
  if (preset) {
    const image = nativeImage.createFromBitmap(Buffer.alloc(64, 255), { width: 4, height: 4 });
    writeFileSync(join(root, brand.icon), image.toPNG());
  }
  writeFileSync(
    join(root, 'uth.workspace.json'),
    JSON.stringify({
      $app: preset ? brand : undefined,
      $views: {
        items: {
          title: 'Items',
          refreshSeconds: 30,
          add: 'create',
          argv: [
            'node',
            '-e',
            "const fs=require('fs');fs.appendFileSync('reads','x');" +
              "const rows=fs.readFileSync('rows.json','utf8');" +
              "process.stdout.write(fs.existsSync('made')?rows.replace('<b>Item</b>','Created'):rows)",
          ],
        },
        more: {
          title: 'More',
          argv: ['node', '-e', "process.stdout.write(require('fs').readFileSync('more.json'))"],
        },
        tool: {
          title: 'Tool',
          icon: preset ? 'settings' : 'clock',
          argv: ['node', '-e', 'console.log(process.argv[1])', JSON.stringify({ rows: [{ id: 'tool', title: 'Tool', page: url + 'tool', needs: 'Look' }] })],
        },
      },
      $panels: [{ title: 'Build <local>', actions: ['watch', 'check', 'apply', 'branch'] }],
      branch: {
        description: 'Branch',
        argv: ['node', '-e', "require('fs').writeFileSync('branched', process.argv[1])", '{parts}'],
        inputs: [{ name: 'parts', title: 'Parts', options: ['a', 'b'], many: true }],
        confirm: ['node', '-e', "setTimeout(() => console.log(JSON.stringify({ ok: true, reasons: [], items: [{ title: 'a', text: 'New <b>', chosen: false }, { title: 'b', text: 'Continues', chosen: true }] })), 500)"],
      },
      apply: {
        description: 'Apply changes',
        confirm: ['node', '-e', `
          const fs = require('fs');
          const mode = fs.readFileSync('answer', 'utf8');
          if (mode === 'fail') { console.error('private'); process.exit(1); }
          if (mode === 'bad') { console.log('private'); process.exit(0); }
          const reply = () => console.log(JSON.stringify({
            ok: mode !== 'blocked', text: 'Review', items: [{ title: '<b>Item</b>', text: process.argv[1] }],
            reasons: mode === 'blocked' ? ['Not ready'] : []
          }));
          if (mode === 'slow') {
            fs.writeFileSync('checking', '');
            setTimeout(() => { reply(); fs.writeFileSync('answered', ''); }, 900);
          }
          else reply();
        `, 'item={row}'],
        argv: ['node', '-e', `
          const fs = require('fs');
          fs.appendFileSync('applied', 'x');
          setTimeout(() => process.exit(fs.readFileSync('answer', 'utf8') === 'error' ? 7 : 0), 300);
        `],
      },
      settle: {
        description: 'Settle',
        row: true,
        argv: ['node', '-e', `
          const fs = require('fs');
          const data = JSON.parse(fs.readFileSync('rows.json', 'utf8'));
          const refused = fs.existsSync('refuse');
          const note = data.rows.find(({ id }) => id === process.argv[1]).notes.items.find(({ id }) => id === process.argv[2]);
          note.done = !note.done;
          if (!refused) fs.writeFileSync('rows.json', JSON.stringify(data));
          console.log(JSON.stringify({ ok: !refused, items: [], reasons: refused ? ['Not allowed'] : [] }));
        `, '{row}', '{note}'],
      },
      create: {
        description: 'Create',
        argv: ['node', '-e', "require('fs').writeFileSync('made',String(process.argv.slice(1)))", '--', '{key}', '{parts}', '{type}'],
        inputs: [
          { name: 'key', title: '<b>Key</b>' },
          { name: 'type', title: 'Type', options: ['two  spaces'] },
          { name: 'parts', title: 'Parts', options: ['a', 'b'], many: true },
        ],
      },
      extra: {
        row: true,
        description: 'Ungrouped',
        argv: ['node', '-e', 'console.log(process.cwd());setInterval(()=>{},1000)'],
      },
      codex: {
        row: true, many: true,
        description: 'Agent',
        argv: ['node', '-e', "process.stdin.setRawMode?.(true);process.stdout.write('\\x1b[?2004hREADY\\r\\n');process.stdin.on('data',d=>process.stdout.write(String(d).replace(/\\x1b\\[20[01]~/g,'').replace(/\\r$/,'SENT').replace(/\\r/g,'\\r\\n')))"],
      },
      'resume-codex': { row: true, description: 'Go on', argv: ['node', '-e', ''] },
      $layouts: restoring ? undefined : require('./fixture.cjs').layouts,
      watch: {
        confirm: restoring ? ['node', '-e', "require('fs').appendFileSync('runs','x')"] : undefined,
        cwd: 'app folder',
        ready: { url: url + 'health', contains: 'Preview ready' },
        description: 'Test input',
        argv: ['node', 'fixture.cjs'],
      },
      check: { description: 'Short job', argv: ['node', '-e', 'console.log("COMPLETE");process.exit(7)'] },
    }),
  );
  writeFileSync(join(root, 'rows.json'), JSON.stringify({
    rows: [
      {
        id: 'TV-1',
        title: '<b>Item</b>',
        detail: '<img src=x>',
        needs: 'Review <output>',
        cwd: 'app folder',
        copy: [{ title: 'Key', text: 'TV-1' }, { title: 'Link', text: 'https://example.com/TV-1' }],
        actions: [{ title: 'Run', run: 'extra' }],
      },
      { id: 'local', title: 'Local page', page: url + 'item' },
      ...Array.from({ length: 30 }, (_, i) => ({
        id: String(i), title: 'Build ' + i,
        actions: i === 1 ? [{ title: 'Review row', run: 'apply' }] : [],
      })),
    ],
  }));
  if (!direct && !restoring) call('open', 'watch');
  process.argv.splice(
    2,
    process.argv.length,
    root,
    direct || preset ? '' : 'watch',
    url,
    preset && !restoring ? 'dev' : '',
    restoring ? call('snapshot').toString() : '',
  );
  if (preset) {
    // A host can announce live names while the initial list is still in flight.
    const { ipcMain } = require('electron');
    const handle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, handler) => {
      if (channel !== 'list') return handle(channel, handler);
      ipcMain.handle = handle;
      let first = true;
      handle(channel, (event, ...args) => {
        if (first) event.sender.send('workspace-event', { type: 'sessions' });
        first = false;
        return handler(event, ...args);
      });
    };
  }
  require('./' + require('./package.json').main);
  // The app would quit with its last window, before the test has put things away.
  app.removeAllListeners('window-all-closed');
  app.on('window-all-closed', () => {});
  await Promise.resolve();
  [win] = BrowserWindow.getAllWindows();
  assert(win, 'Desktop entry point did not open a workspace');
  // What the person takes from a menu of the system.
  Menu.buildFromTemplate = (items) => ({
    popup({ callback, x, y }) {
      if (x !== undefined) offeredPoint = { x, y };
      offered = items.flatMap(({ label, type, submenu }) => submenu?.map((one) => label + ' ' + one.label) ?? label ?? type);
      items.flatMap((item) => item.submenu ?? item).find(({ label }) => label && label === choice)?.click();
      callback();
    },
  });
  const wc = win.webContents;

  if (preset) {
    // Deliver PTY events in order, after the select IPC reply.
    const send = wc.send.bind(wc);
    const delayed = [];
    wc.send = (channel, event) => {
      if (channel === 'workspace-event' && event.type === 'attached' && event.name === 'watch') {
        setTimeout(() => {
          wc.send = send;
          for (const args of delayed) send(...args);
        }, 80);
      } else if (!delayed.length) return send(channel, event);
      delayed.push([channel, event]);
    };
  }
  win.removeAllListeners('ready-to-show');
  // Windows draws a window that is not shown once a second.
  if (process.platform === 'win32') win.showInactive();
  const errors = [];
  wc.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  wc.setBackgroundThrottling(false);
  const js = (code) => wc.executeJavaScript(code);
  const read = () =>
    js(`import('./renderer.js').then(({term:t})=>{
    const bar=document.querySelector('.tab:not([hidden]) .focused .ended');
    if(bar)return bar.innerText;
    if(!t)return document.querySelector('#overview').innerText;
    const b=t.buffer.active;
    return Array.from({length:t.rows},(_,i)=>b.getLine(i+b.length-t.rows)?.translateToString(true)).join('\\n')
  })`);
  if (preset) {
    await until(() => js("document.querySelector('#logo img')?.naturalWidth > 0"));
    assert.equal(await js("document.querySelector('#rail header').textContent"), brand.title);
    await until(() => win.getTitle() === brand.title);
  } else {
    await until(() => js("document.title.endsWith(' · UTH')"));
    assert.equal(await js("document.querySelector('#rail header').textContent.trim()"), 'UTH Workspace');
  }
  console.log('Window and rail branding PASS');
  if (restoring) {
    assert.deepEqual(await js('workspace.appearance()'), require('./test.cjs').chosen);
    assert(Math.abs(wc.zoomFactor - 1.15) < 0.001);
    await js('workspace.appearance(null)');
  } else assert.equal(await js('workspace.appearance().then(v=>v.theme)'), 'dark');
  if (restoring) {
    await until(() => js("!document.body.inert && document.querySelectorAll('.pane').length===4"));
    assert.equal(await js("document.querySelector('.tab-button.current').dataset.name"), 'shell-2');
    assert.equal(await js("document.querySelector('.right').style.getPropertyValue('--ratio')"), '54%');
    assert.equal(await js("document.querySelectorAll('.tab[hidden] .right .down .pane').length"), 2);
    assert.equal(readFileSync(join(root, 'app folder', 'runs'), 'utf8'), 'x');
    assert.equal(await js("document.getElementById('ask').open"), false);
    await js("document.querySelector('#views details:last-child summary').click()");
    await until(() => js("!!document.querySelector('#views .fold[aria-expanded=false]')"));
    assert.equal(await js("document.querySelector('#views details:last-child .filters input').value"), '');
    assert.equal(await js("document.querySelector('#views .values input').checked"), true);
    approve = true;
    const closed = new Promise((resolve) => win.once('closed', resolve));
    win.close();
    await closed;
    console.log('Restore without action replay PASS');
    return;
  }
  if (preset) {
    await until(() =>
      js("!document.body.inert && document.querySelector('.tab-button.current')?.dataset.name==='watch'"),
    );
    assert.equal(await js("document.querySelectorAll('.tab[hidden] .right .down .pane').length"), 2);
    assert.equal(await js("document.querySelectorAll('.pane').length"), 4);
    await js("document.getElementById('refresh').click()");
    await js(`document.querySelector('.divider').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
    document.getElementById('save').click()`);
    await until(() => js("document.getElementById('state').textContent.startsWith('Saved')"));
    console.log('Layout and action startup OK');
  } else if (direct) {
    await until(() => js("!document.getElementById('overview').hidden && document.querySelectorAll('.start button').length===1"));
    await js("document.querySelector('#panels .row[data-name=watch] button').click()");
  }
  await until(async () => (await read()).includes('READY'));
  await until(() => js("document.querySelector('#panels .activity')?.textContent === 'Open'"));
  assert.equal(probes, 0);
  for (const expected of ['Failed', 'Ready']) {
    await js("document.getElementById('refresh').click(); document.querySelector('#panels .probe').click()");
    await until(() =>
      js("document.querySelector('#panels .probe')?.textContent === " + JSON.stringify(expected)),
    );
  }
  assert.match(
    await js("document.querySelector('#panels [data-name=watch] button').title"),
    /^Open existing session · watch[\s\S]*Directory: app folder/,
  );
  assert.doesNotMatch(
    await js("document.querySelector('#panels [data-name=check] button').title"),
    /Open existing session/,
  );
  assert.equal(probes, 2);
  await js("document.querySelector('#layout-checks button').click()");
  await until(() => js("document.querySelector('#layout-checks output')?.textContent === 'watch · Ready'"));
  assert.equal(probes, 3);
  console.log('Readiness checks PASS');
  await until(() => win.contentView.children.length);
  const page = win.contentView.children[0].webContents;
  await until(async () => (await page.executeJavaScript('document.body?.innerText')) === 'Preview ready');
  assert.equal(
    await page.executeJavaScript('typeof window.workspace+typeof window.require'),
    'undefinedundefined',
  );
  for (const value of [
    'file:///tmp',
    'http://example.org',
    'javascript:alert(1)',
    'https://user@example.org',
  ])
    assert(!allowed(value));
  await page.executeJavaScript("location.href='/next'", true);
  await until(
    async () => page.getURL() === url + 'next' && (await js("!document.getElementById('back').disabled")),
  );
  await js("document.getElementById('back').click()");
  await until(() => page.getURL() === url);
  assert.equal(
    win.contentView.children[0].getBounds().y,
    await js("document.getElementById('preview').getBoundingClientRect().top"),
    'preview aligns with toolbar',
  );
  await js(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',metaKey:true,ctrlKey:true,shiftKey:true}));
    {const q=document.getElementById('query');q.value='watch';q.dispatchEvent(new Event('input'))}`);
  await until(() => !win.contentView.children[0].getVisible());
  assert.equal(await js("document.querySelector('#matches button')?.innerText.includes('Go to')"), true);
  assert.equal(await js("document.querySelectorAll('#matches button').length"), 2);
  await js("document.getElementById('query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))");
  await until(() => win.contentView.children[0].getVisible());
  assert.equal(win.contentView.children[0].webContents, page);
  assert.equal(probes, 3);
  const selectPage = "document.querySelector('#views article[data-id=local] .title').click()";
  await until(() => js("!!document.querySelector('#views article[data-id=local]')"));
  await js(selectPage);
  await until(() => win.contentView.children[1]?.getVisible());
  const local = win.contentView.children[1];
  await until(() => local.webContents.executeJavaScript("document.body?.innerText === 'Preview ready'"));
  assert.notEqual(local.webContents.session, page.session);
  assert.equal(await local.webContents.executeJavaScript('typeof window.workspace+typeof window.require'), 'undefinedundefined');
  const { shell } = require('electron');
  const outside = [];
  shell.openExternal = async (address) => outside.push(address);
  const copying = "window.open('https://example.com/a');window.open('http://127.0.0.1/a');navigator.permissions.query({name:'clipboard-write'}).then((p)=>p.state)";
  assert.equal(await local.webContents.executeJavaScript(copying), 'granted');
  assert.equal(await page.executeJavaScript("navigator.permissions.query({name:'clipboard-write'}).then((p)=>p.state)"), 'denied');
  await until(() => outside.length);
  assert.deepEqual(outside, ['https://example.com/a']);
  await require('./test.cjs').browsing({ page, url, js, until, outside });
  assert.equal(await js("document.querySelector('.tab-button.current').title"), 'Local page');
  assert(win.contentView.children[0].getVisible());
  assert.equal(local.getBounds().width, await js("Math.floor(document.getElementById('terminal').getBoundingClientRect().width)"));
  assert(await js("import('./panes.js').then(m => m.snapshot().panes.every(p => p.name !== 'Local page'))"));
  await local.webContents.executeJavaScript('window.marker = 1');
  await require('./test.cjs').appearance({ win, root, js, until, local, preset, point: () => offeredPoint });
  await js("document.getElementById('ask').showModal()");
  await until(() => !local.getVisible());
  await js("document.getElementById('ask').close();document.getElementById('home').click()");
  await until(() => !local.getVisible() && win.contentView.children[0].getVisible());
  await js(selectPage);
  await until(() => local.getVisible());
  assert.equal(await local.webContents.executeJavaScript('window.marker'), 1);
  await js("document.getElementById('dismiss').click()");
  await until(() => !local.webContents || local.webContents.isDestroyed());
  let picked = false;
  dialog.showOpenDialog = async () => {
    picked = true;
    return { canceled: true };
  };
  await js("document.getElementById('commands').click();{const q=document.getElementById('query');q.value='another project';q.dispatchEvent(new Event('input'))}document.querySelector('#matches button').click()");
  await until(() => picked);
  console.log('Palette selection, project cancellation and preview bounds PASS');
  const width = win.contentView.children[0].getBounds().width;
  await js("document.querySelector('#split').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))");
  await until(() => win.contentView.children[0].getBounds().width > width);
  await js("document.querySelector('#split').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))");
  await until(() => win.contentView.children[0].getBounds().width <= width + 1);
  assert.equal(
    await js("document.getElementById('detect').click();document.getElementById('url').value"),
    url,
  );
  const samples = [];
  const press = (key) =>
    js(`import('./renderer.js').then(({term:t})=>{
      t.focus();
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',keyCode:'${key}'.toUpperCase().charCodeAt(0),bubbles:true,cancelable:true}));
    })`);
  for (let n = 1; n <= 10; n++) {
    if (n === 10) {
      await press('s');
      await until(async () => (await read()).includes('stream-9'));
    }
    const start = performance.now();
    await press(n === 9 ? 'b' : 'p');
    await js(`import('./renderer.js').then(({term:t})=>new Promise((resolve,reject)=>{
      const deadline=performance.now()+5000;
      function check(){
        const b=t.buffer.active;
        for(let i=Math.max(0,b.cursorY-3);i<=b.cursorY;i++)
          if(b.getLine(b.length-t.rows+i)?.translateToString(true).includes('${n === 10 ? 'stream-' : 'ack-'}${n}'))return requestAnimationFrame(()=>resolve(true));
        if(performance.now()>deadline)return reject(Error('input timeout #${n}'));
        requestAnimationFrame(check);
      }
      check();
    }))`);
    samples.push(Math.round(performance.now() - start));
  }
  assert(!(await read()).includes('stream-end'));
  await until(async () => (await read()).includes('stream-end'));
  console.log('Input to frame ms (8 idle, burst, during stream)', samples);
  const memory = () =>
    Math.round(app.getAppMetrics().reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024);
  console.log('Electron total working sets MiB', memory());
  const cols = () => js("import('./renderer.js').then(m=>m.term.cols)");
  const [widthBefore, heightBefore] = win.getContentSize();
  win.setContentSize(900, 570);
  await js("document.getElementById('split').dispatchEvent(new MouseEvent('dblclick'))");
  await until(() => js("document.body.classList.contains('folded') && innerWidth===900"));
  await until(async () => (await cols()) >= 64 && (await cols()) < 80);
  assert(
    await js(
      "document.body.scrollWidth===innerWidth && document.querySelector('form').scrollWidth<=document.querySelector('form').clientWidth",
    ),
  );
  win.setContentSize(widthBefore, heightBefore);
  await until(() => js("!document.body.classList.contains('folded')"));
  await until(async () => (await cols()) >= 80);
  let before = await cols();
  await js("document.getElementById('sidebar').click()");
  await until(async () => (await cols()) > before);
  assert.equal(await js("document.getElementById('sidebar').getAttribute('aria-expanded')"), 'false');
  await js("document.getElementById('sidebar').click()");
  await until(async () => (await cols()) === before);
  await js(
    "window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyL',metaKey:true,ctrlKey:true,altKey:true}))",
  );
  assert.equal(await js('document.activeElement.id'), 'url');
  await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await js("document.querySelector('.pane.focused').contains(document.activeElement)"), true);
  console.log('Sidebar and keyboard focus PASS');
  await js("document.getElementById('close').click()");
  await until(async () => page.isDestroyed() && (await cols()) > before);
  await delay(300);
  console.log('After close MiB', memory(), 'columns', before, await cols());
  await js("document.getElementById('toggle').click()");
  assert.equal(win.contentView.children.length, 0);
  assert.equal(await js("document.querySelector('#panels summary').textContent"), 'Build <local>');
  assert.equal(await js("document.querySelector('#panels [data-name=watch] .activity').textContent"), 'Open');
  await js("document.querySelector('#panels [data-name=check] .activity').click()");
  await until(async () => (await read()).includes('Ended with code 7'));
  assert(!(await read()).includes('READY'));
  if (direct) {
    await until(() =>
      js("document.querySelector('#panels [data-name=check] .activity')?.textContent==='Exit 7'"),
    );
    await js("document.querySelector('#panels [data-name=watch] button').click()");
    await until(async () => (await read()).includes('stream-end'));
    await js("document.querySelector('#panels [data-name=check] .activity').click()");
    assert((await read()).includes('Ended with code 7'));
  }
  const click = (id) => js(`document.getElementById('${id}').click()`);
  const count = () => js("document.querySelectorAll('.tab:not([hidden]) .pane').length");
  const send = (word) => js(`import('./panes.js').then(m=>workspace.input(m.active.id,'echo ${word}\\r'))`);
  await js("document.querySelector('.tab-button[data-name=watch]').click()");
  await until(() => js("document.querySelector('.tab-button.current')?.dataset.name==='watch'"));
  await delay(100);
  before = await cols();
  const key = (code) =>
    js(
      `window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}',metaKey:true,ctrlKey:true,altKey:true}))`,
    );
  const focused = (name) => js(`import('./panes.js').then(m=>m.active?.id && m.active?.name==='${name}')`);
  await key('KeyD');
  await until(
    async () =>
      (await count()) === 2 &&
      (await focused(preset ? 'shell-2' : 'shell')) &&
      (await cols()) < before,
  );
  await send('RIGHT_OK');
  await until(async () => (await read()).includes('RIGHT_OK'));
  await click('down');
  await until(async () => (await count()) === 3 && (await focused(preset ? 'shell-3' : 'shell-2')));
  await send('BELOW_OK');
  await until(async () => (await read()).includes('BELOW_OK'));
  assert(!(await read()).includes('RIGHT_OK'));
  assert.equal(
    await js("getComputedStyle(document.querySelector('.group .pane.focused')).outlineStyle"),
    'solid',
    'focused pane must be visible',
  );
  const narrow = await cols();
  await click('zoom');
  await until(async () => (await cols()) === before);
  await click('zoom');
  await until(async () => (await cols()) === narrow);
  const divider = "document.querySelector('.tab:not([hidden]) .right > .divider')";
  await js(divider + ".dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))");
  await until(async () => (await cols()) > narrow);
  await js(divider + ".dispatchEvent(new MouseEvent('dblclick'))");
  await until(async () => (await cols()) === narrow);
  console.log('Three panes + one background tab MiB', memory());
  await key('BracketLeft');
  await until(async () => (await read()).includes('RIGHT_OK'));
  assert(!(await read()).includes('BELOW_OK'));
  if (direct && !hosted) {
    await click('dismiss');
    await delay(100);
    assert.equal(await count(), 3);
  }
  approve = true;
  await click('dismiss');
  await until(async () => (await count()) === 2);

  await until(async () => (await read()).includes('BELOW_OK'));
  await click('dismiss');
  await until(async () => (await count()) === 1 && (await cols()) === before);
  await press('p');
  await until(async () => (await read()).includes('ack-11'));
  console.log('Nested splits, focus, isolation and resize OK');
  assert.equal(readFileSync(join(root, 'app folder', 'runs'), 'utf8'), 'x', 'watch must start only once');
  assert(await js("document.querySelector('#views details').open && document.querySelector('#views details:last-child > p').hidden"));
  await until(() => js("document.querySelector('#views strong')?.textContent === '<b>Item</b>'"));
  assert.equal(await js("document.querySelectorAll('#views img,#views article b').length"), 0);
  const covers = [];
  wc.on('console-message', ({ message }) => message.startsWith('cover:') && covers.push(message.slice(6)));
  await js(`new MutationObserver(() => {
    const cover = document.querySelector('.cover p');
    if (cover) console.log('cover:' + cover.textContent);
  }).observe(document.getElementById('terminal'), { childList: true, subtree: true })`);
  await js("document.querySelector('#views details > button.add').click()");
  await js("document.querySelector('#ask form').requestSubmit()");
  assert(await js("document.getElementById('ask').open"), 'an empty answer must not be taken');
  assert.equal(await js("document.querySelectorAll('#ask b').length"), 0);
  await js(
    "const key=document.querySelector('#ask label input');key.value='K 1';key.dispatchEvent(new Event('input'));document.querySelector('#ask fieldset input').click();document.querySelector('#ask form').requestSubmit()",
  );
  if (!direct) {
    await until(async () => (await focused('create')) && (await read()).includes('Press Enter'));
    await js("import('./panes.js').then(m=>workspace.input(m.active.id,'\\r'))");
  }
  if (hosted) await until(() => covers.includes('Create…'));
  await until(() => js("document.querySelector('#views strong')?.textContent === 'Created'"));
  assert.equal(readFileSync(join(root, 'made'), 'utf8'), 'K 1,b,two  spaces');
  await until(() => js("!document.querySelector('.tab-button[data-name=create]')"));
  console.log('Action form PASS');
  await require('./test.cjs').confirmation({ root, js, until, wc });
  const menu = async (from, label, type = 'contextmenu') => {
    choice = label;
    offered = undefined;
    await js(from + `.dispatchEvent(new MouseEvent('${type}',{bubbles:true,cancelable:true,button:${type === 'click' ? 0 : 2}}))`);
    await until(() => offered);
    return offered;
  };
  rowSession = JSON.parse(call('view', 'items')).rows[0].actions[0].session;
  await require('./test.cjs')({
    root, js, until, wc, hosted,
    menu,
    active: async () => (await focused(rowSession)) && (await read()).includes('app folder'),
  });
  const state = (name, state) =>
    wc.send('workspace-event', { type: 'session', name, state, message: '<img src=x>' });
  const tag = "document.querySelector('#views article small')";
  state(rowSession, 'blocked');
  await until(() => js(tag + ".textContent==='Needs you' && document.querySelector('.tab-button.current').dataset.state==='blocked'"));
  assert.equal(await js("document.querySelectorAll('#views img, .tab-button img').length"), 0);
  await js("document.getElementById('home').click()");
  await until(() => focused('watch'));
  state('watch', 'done');
  state(rowSession, 'done');
  await until(() => js(tag + ".textContent==='Finished'"));
  await js("document.querySelector('#views article .title').click()");
  await until(() => focused(rowSession));
  await until(() => js(tag + '.hidden'));
  state(rowSession, 'working');
  await until(() => js(tag + ".textContent==='Working'"));
  console.log('View rendering, row action and state PASS');
  await js("document.getElementById('home').click()");
  await until(() => focused('watch'));
  const tabCount = await js("document.querySelectorAll('.tab-button').length");
  await js("document.getElementById('new').click(); document.getElementById('new').click()");
  await until(() => js(`document.querySelectorAll('.tab-button').length === ${tabCount + 2} && import('./panes.js').then(m => !!m.active?.id)`));
  assert.deepEqual(await js("[...document.querySelectorAll('.tab-button:not([hidden])')].slice(-2).map((tab) => tab.textContent)"), preset ? ['Shell 2', 'Shell 3'] : ['Shell', 'Shell 2']);
  console.log('Queued shell tabs PASS');
  if (hosted) await require('./test.cjs').agents({ root, js, until, menu });
  await require('./test.cjs').filters({ root, js, until, wc });
  if (preset) await js('workspace.appearance(' + JSON.stringify(require('./test.cjs').chosen) + ')');
  else {
    await require('./test.cjs').looks({ win, root, js, until, delay });
    await require('./test.cjs').files({ win, root, js, until, delay, choose: (label) => { choice = label; } });
  }
  assert.deepEqual(errors, []);
  if (!preset) {
    const gone = new Promise((resolve) => wc.once('render-process-gone', resolve));
    wc.forcefullyCrashRenderer();
    await gone;
  }
  const closed = new Promise((resolve) => win.once('closed', resolve));
  win.close();
  await closed;
  if (!direct) assert(call('status').toString().includes('watch'));
  console.log('PASS');
}
app
  .whenReady()
  .then(run)
  .then(
    () => finish(0),
    async (e) => {
      console.error(e);
      if (win && !win.isDestroyed())
        console.log(await win.webContents.executeJavaScript('document.body.innerText.slice(0,350)'));
      finish(1);
    },
  );
/** What goes on without the window would hold the folder of the test. */
async function endHosted() {
  const { Sessions } = await import('./client/sessions.ts');
  const { program } = await import('./client/program.ts');
  const sessions = new Sessions(realpathSync(root), { node: program('node').file, idle: 300 }, () => {});
  await sessions.start();
  for (const { name } of sessions.list()) await sessions.stop(name);
  sessions.leave();
  await delay(1500);
}
async function finish(code) {
  if (hosted) await endHosted().catch(console.error);
  if (!direct)
    for (const name of [rowSession, 'create', 'watch', 'check', 'shell', 'shell-2', 'shell-3', 'shell-4', 'shell-5', 'tools', 'logs'].filter(
      Boolean,
    ))
      try {
        call('stop', name);
      } catch {}
  server.close();
  app.exit(code);
}
