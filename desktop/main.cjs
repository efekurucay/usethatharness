const { app, clipboard, nativeImage, nativeTheme, BrowserWindow, Menu, ipcMain, dialog, powerMonitor, shell: system } = require('electron');
const { join, basename, dirname, relative, isAbsolute, sep } = require('node:path');
const { realpathSync, readFileSync, writeFileSync, renameSync, watch, chmodSync, existsSync, statSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const pty = require('node-pty');
const { browser, allowed, keptProfile } = require('./browser.cjs');
const execute = promisify(execFile);
// In the Windows package uth.exe is beside the folder of the app, and Node.js for the terminal host in it.
const packaged = app.isPackaged && process.platform === 'win32';
const cli = app.isPackaged && process.platform === 'darwin'
  ? join(dirname(process.execPath), 'uth')
  : process.env.UTH_WORKSPACE_CLI || (packaged ? join(dirname(process.execPath), '..', 'uth.exe') : 'uth');
const valid = (name) => typeof name === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(name);
const dimensions = (c, r) =>
  Number.isSafeInteger(c) && Number.isSafeInteger(r) && c >= 2 && r >= 2 && c <= 1000 && r <= 500;

// The macOS prebuild ships a non-executable PTY helper in the npm tarball.
if (process.platform === 'darwin') {
  const helper = join(__dirname, 'node_modules/node-pty/prebuilds/darwin-' + process.arch, 'spawn-helper');
  if (existsSync(helper) && !(statSync(helper).mode & 0o100)) chmodSync(helper, 0o755);
}

// PowerShell writes in the code page of the console, which is not UTF-8 on its own.
const POWERSHELL = [
  '-NoLogo',
  '-NoExit',
  '-Command',
  '[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
];

/** The real path of something in the project. Nothing when it leads out of it. */
function within(root, path) {
  const file = realpathSync(join(root, path));
  const local = relative(realpathSync(root), file);
  if (!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep)) return file;
}
function projectIcon(root, icon) {
  // Recheck the target at use time. Only a decoded, resized image reaches the page.
  const file = within(root, icon);
  if (!file) return;
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) return;
  const png = readFileSync(file);
  if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') return;
  if (png.readUInt32BE(16) > 1024 || png.readUInt32BE(20) > 1024) return;
  const image = nativeImage.createFromBuffer(png);
  if (!image.isEmpty()) return image;
}

const defaults = {
  theme: 'dark', size: 'Normal', accent: 'Blue', density: 'Comfortable',
  fontSize: 13, fontFamily: '', cursorBlink: false,
};
const zoom = { Small: 0.9, Normal: 1, Large: 1.15 };
function validAppearance(value) {
  return value && Object.keys(value).length === Object.keys(defaults).length &&
    ['system', 'dark', 'light'].includes(value.theme) &&
    Object.keys(zoom).includes(value.size) &&
    ['Blue', 'Violet', 'Green', 'Orange', 'Grey'].includes(value.accent) &&
    ['Comfortable', 'Compact'].includes(value.density) &&
    Number.isInteger(value.fontSize) && value.fontSize >= 10 && value.fontSize <= 20 &&
    typeof value.fontFamily === 'string' && value.fontFamily.length <= 128 &&
    typeof value.cursorBlink === 'boolean';
}

function createWorkspace(root, initial = {}, connectPreview) {
  const directory = app.getPath('userData');
  const preferences = join(directory, 'appearance.json');
  function readAppearance() {
    try {
      const value = JSON.parse(readFileSync(preferences, 'utf8'));
      if (validAppearance(value)) return value;
    } catch {
      // Missing or unreadable preferences use the same defaults.
    }
    return defaults;
  }
  let appearance = readAppearance();
  nativeTheme.themeSource = appearance.theme;
  const background = () => nativeTheme.shouldUseDarkColors ? '#101217' : '#ffffff';
  const overlay = () => ({
    color: nativeTheme.shouldUseDarkColors ? '#191b1f' : '#f4f5f7',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#b4b8bf' : '#414957',
    height: Math.round(44 * zoom[appearance.size]),
  });
  const cwd = realpathSync(root);
  const direct = process.env.UTH_DIRECT_PTY === '1';
  // Terminals that go on without the window: on Windows in a host of our own, elsewhere in tmux.
  const hosted = process.platform === 'win32' && !direct;
  const file = join(__dirname, 'index.html');
  const win = new BrowserWindow({
    width: 1480,
    height: 930,
    minWidth: 900,
    minHeight: 540,
    show: false,
    title: 'UTH Workspace',
    backgroundColor: background(),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } }
      : process.platform === 'win32'
        ? { titleBarStyle: 'hidden', titleBarOverlay: overlay() }
        : {}),
    webPreferences: {
      zoomFactor: zoom[appearance.size],
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const wc = win.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const trusted = (e) =>
    e.sender === wc && e.senderFrame === wc.mainFrame && e.senderFrame.url === pathToFileURL(file).href;
  const notify = (data) => {
    if (!wc.isDestroyed()) wc.send('workspace-event', data);
  };
  const pages = new Map();
  const preview = browser(win, notify);
  // The embedding application can take over links of the project's pages.
  const link = connectPreview?.(win, preview.openLocal, keptProfile());
  const invoke = (key, fn) =>
    ipcMain.handle(key, (e, ...args) => {
      if (!trusted(e)) throw Error('Unexpected sender');
      return fn(...args);
    });
  const listen = (key, fn) =>
    ipcMain.on(key, (e, ...args) => {
      if (trusted(e)) fn(...args);
    });
  function chrome() {
    win.setBackgroundColor(background());
    if (process.platform === 'win32') win.setTitleBarOverlay(overlay());
  }
  function apply(value) {
    if (JSON.stringify(appearance) === JSON.stringify(value)) return;
    const previous = appearance;
    appearance = value;
    if (previous.theme !== value.theme) nativeTheme.themeSource = value.theme;
    if (previous.size !== value.size) wc.setZoomFactor(zoom[value.size]);
    if (previous.size !== value.size || previous.theme !== value.theme) chrome();
    notify({ type: 'appearance', value });
  }
  nativeTheme.on('updated', chrome);
  // Each project runs in its own process. Atomic replacement changes the file's inode.
  const watcher = watch(directory, (_, name) => {
    if (!name || name === 'appearance.json') apply(readAppearance());
  });
  win.once('closed', () => {
    watcher.close();
    nativeTheme.off('updated', chrome);
  });
  wc.on('did-finish-load', () => wc.setZoomFactor(zoom[appearance.size]));
  invoke('appearance', (change) => {
    if (change === undefined) return appearance;
    const value = change === null ? defaults : { ...readAppearance(), ...change };
    if (!validAppearance(value)) throw Error('Invalid appearance setting');
    const temp = preferences + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    renameSync(temp, preferences);
    apply(value);
    return value;
  });
  async function call(...args) {
    const { stdout } = await execute(cli, ['--json', 'workspace', ...args], {
      cwd,
      windowsHide: true,
      timeout: ['confirm', 'note'].includes(args[0]) ? 67000 : 6000,
      maxBuffer: 524288,
    });
    return JSON.parse(stdout);
  }
  const loading =
    hosted &&
    Promise.all([import('./client/sessions.ts'), import('./client/program.ts')]).then(([{ Sessions }, { program }]) => ({
      program,
      // Not the Node.js of Electron: a host that ran from the app would hold its files.
      sessions: new Sessions(cwd, { node: packaged ? join(process.resourcesPath, 'node.exe') : program('node').file, ...(process.env.UTH_TEST_IDLE && { idle: Number(process.env.UTH_TEST_IDLE) }) }, notify),
    }));
  let sessions;
  const ready = loading
    ? loading.then(async (host) => {
        sessions = host.sessions;
        await sessions.start();
        return host;
      })
    : Promise.resolve();
  ready.catch(() => {});
  const clients = new Map();
  const exits = new Set();
  let closing = false;
  let nextId = 0;
  function detach(id) {
    sessions?.detach(id);
    const client = clients.get(id);
    if (!client) return;
    clients.delete(id);
    client.term.resume();
    client.term.kill();
  }
  function detachAll() {
    for (const id of clients.keys()) detach(id);
    sessions?.leave();
    for (const page of pages.values()) page.close();
    pages.clear();
    preview.close();
  }
  invoke('project', async () => {
    const choice = await dialog.showOpenDialog(win, {
      title: 'Open trusted project',
      properties: ['openDirectory'],
    });
    if (choice.canceled) return;
    await execute(cli, ['workspace', 'desktop'], {
      cwd: choice.filePaths[0],
      windowsHide: true,
      timeout: 6000,
    });
  });
  invoke('list', async () => {
    const [state, manifest] = await Promise.all([
      hosted
        ? ready.then(({ sessions }) => {
            const all = sessions.list();
            const terminals = all.filter(({ code }) => code === null).map(({ name }) => name);
            return { root: cwd, terminals, sessions: all };
          })
        : direct
          ? { root: cwd, terminals: Array.from(clients.values(), (c) => c.name) }
          : call('status'),
      call('list').catch((err) => ({ actions: {}, problem: err.stderr })),
    ]);
    const startup = initial ?? {};
    if (initial && manifest.app?.icon) {
      try {
        const image = projectIcon(manifest.root, manifest.app.icon);
        if (image) {
          if (process.platform === 'darwin') app.dock.setIcon(image);
          else win.setIcon(image);
          startup.logo = image.resize({ width: 64, height: 64 }).toDataURL();
        } else manifest.problem = 'Expected a PNG icon up to 1024 × 1024.';
      } catch {
        manifest.problem = 'Could not load project icon.';
      }
    }
    initial = null;
    return { ...state, ...manifest, project: basename(state.root), initial: startup, direct, hosted };
  });
  invoke('view', (name) => {
    if (!valid(name)) throw Error('Invalid view');
    // A failed command can carry private page addresses in its captured output.
    return call('view', name).catch(() => {
      throw Error('Project view unavailable');
    });
  });
  /** One more terminal of an action has a number after the name of the first. */
  const another = (name, context) => !!context && (context.view ? /^row-[0-9a-f]{24}-\d+$/.test(name) : name !== context.run);
  function actionArgs(name, context) {
    if (!valid(name)) throw Error('Invalid action');
    if (!context) return [name];
    // Another terminal of an action that needs no row.
    if (!context.view && !context.rowId && valid(context.run)) return [context.run];
    if (!valid(context.run) || !valid(context.view) || typeof context.rowId !== 'string')
      throw Error('Invalid row action');
    return [context.run, '--view', context.view, '--row=' + context.rowId];
  }
  invoke('confirm', (name, context) =>
    call('confirm', ...actionArgs(name, context)).catch(() => null),
  );
  invoke('note', (context, id) => {
    if (typeof id !== 'string') throw Error('Invalid note');
    return call('note', ...actionArgs(context?.run, context), '--note=' + id).catch(() => null);
  });
  invoke('verify', async (name, layout) => {
    if (!valid(name)) throw Error('Invalid action');
    try {
      return await call('verify', layout === true ? '--layout' : '--', name);
    } catch (error) {
      if (error.code === 1 && error.stdout) return JSON.parse(error.stdout);
      throw Error('Could not check service. Refresh the project actions.');
    }
  });
  invoke('save', (plan) => call('snapshot', '--save', JSON.stringify(plan)));
  invoke('select', async (name, mode, cols, rows, context, inputs) => {
    if (!['shell', 'open', 'confirmed', 'attach'].includes(mode) || !dimensions(cols, rows))
      throw Error('Invalid terminal');
    const id = ++nextId;
    const shell = mode === 'shell';
    if (context && mode === 'attach') throw Error('Invalid row action');
    const folder = shell && typeof context?.cwd === 'string' ? within(cwd, context.cwd) : cwd;
    if (!folder) throw Error('Invalid folder');
    const action = actionArgs(name, context);
    for (const [key, value] of Object.entries(inputs ?? {})) {
      if (!valid(key) || typeof value !== 'string') throw Error('Invalid input');
      action.push('--input=' + key + '=' + value);
    }
    if (hosted) {
      const { sessions, program } = await ready;
      if (mode !== 'attach' && !sessions.runs(name)) {
        const { file, args } = program(shell ? 'powershell' : cli);
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^ELECTRON_/i.test(key)));
        await sessions.open(name, { file, args: [...args, ...(shell ? POWERSHELL : ['workspace', 'run', ...action])], cwd: folder, env }, cols, rows, context?.view && { view: context.view, rowId: context.rowId, run: context.run });
      }
      if (closing || win.isDestroyed()) return;
      notify({ type: 'attached', name, id });
      sessions.attach(id, name, cols, rows);
      return;
    }
    // A tmux attachment reports detachment, not the exit code of the confirmed command.
    const foreground = direct || mode === 'confirmed';
    if (!foreground && mode !== 'attach') {
      const result = await call('open', ...(shell ? ['--shell', ...(context?.cwd ? ['--cwd=' + context.cwd] : []), name] : ['--hold', ...(another(name, context) ? ['--as=' + name] : []), ...action]));
      if (result.started !== name) throw Error('Session name mismatch');
    }
    if (closing || win.isDestroyed()) return;
    const executable =
      direct && shell
        ? process.platform === 'win32'
          ? 'powershell.exe'
          : process.env.SHELL || '/bin/sh'
        : cli;
    if (direct && mode === 'attach') throw Error('Session has ended');
    const args = foreground
      ? shell
        ? process.platform === 'win32'
          ? ['-NoLogo', '-NoProfile']
          : []
        : ['workspace', 'run', ...action]
      : ['workspace', 'attach', name];
    const term = pty.spawn(executable, args, {
      cwd: direct ? folder : cwd,
      cols,
      rows,
      name: 'xterm-256color',
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
    const exit = Promise.withResolvers();
    exits.add(exit.promise);
    const client = { id, term, name, foreground };
    clients.set(id, client);
    notify({ type: 'attached', name, id });
    // Coalesce small PTY fragments. Pause the reader if the canvas falls behind.
    let pending = '',
      waiting = false,
      timer,
      paused = false;
    function flush() {
      timer = null;
      if (!clients.has(id) || waiting || !pending) return;
      waiting = true;
      notify({ type: 'data', id, text: pending });
      pending = '';
    }
    term.onData((text) => {
      if (!clients.has(id)) return;
      pending += text;
      if (pending.length >= 65536 && !paused) {
        term.pause();
        paused = true;
      }
      if (!waiting && !timer) timer = setTimeout(flush, 4);
    });
    client.ack = () => {
      waiting = false;
      if (paused) {
        term.resume();
        paused = false;
      }
      if (!timer) flush();
    };
    term.onExit(({ exitCode }) => {
      exits.delete(exit.promise);
      exit.resolve();
      clearTimeout(timer);
      if (!clients.has(id)) return;
      if (pending) notify({ type: 'data', id, text: pending });
      clients.delete(id);
      notify({ type: 'detached', id, exitCode });
    });
  });

  function confirmStop(name) {
    return (
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: 'Stop ' + name + '?',
        detail: 'Unsaved work may be lost.',
        buttons: ['Cancel', 'Stop'],
        cancelId: 0,
        defaultId: 0,
      }) === 1
    );
  }
  invoke('remove', (id) => {
    const client = clients.get(id);
    if (client && direct && !confirmStop(client.name)) return false;
    detach(id);
    return true;
  });
  invoke('stop', async (name) => {
    if (!valid(name) || direct) throw Error('Invalid session');
    await (hosted ? sessions.stop(name) : call('stop', name));
  });
  listen('input', (id, text) => {
    if (typeof text !== 'string') return;
    if (hosted) sessions?.type(id, text);
    else clients.get(id)?.term.write(text);
  });
  listen('fit', (id, c, r) => {
    if (!dimensions(c, r)) return;
    if (hosted) return sessions?.resize(id, c, r);
    clients.get(id)?.term.resize(c, r);
    notify({ type: 'size', id, cols: c, rows: r });
  });
  listen('ack', (id, mark) => {
    if (!hosted) clients.get(id)?.ack();
    else if (mark) sessions?.drawn(id, mark);
  });
  listen('look', (id) => sessions?.look({ pane: id }));
  win.on('focus', () => sessions?.look({ watched: true }));
  win.on('blur', () => sessions?.look({ watched: false }));
  // How long each place was in front, for a project that asks for it. Kept by the project, not here.
  let place, since;
  const glances = new Map();
  let asked = false;
  /** Tells what has passed until now, and goes on counting unless the person is away. */
  function told(until = Date.now(), away = false) {
    // A glance is not told, but still counts for the place it was at.
    const from = place && since ? since - (glances.get(place.key) ?? 0) : until;
    if (place && since && until - from < 10000) glances.set(place.key, Math.max(0, until - from));
    else if (place && since) {
      glances.delete(place.key);
      const { key, ...what } = place;
      execute(cli, ['workspace', 'record', JSON.stringify({ ...what, from: new Date(from).toISOString(), to: new Date(until).toISOString() })],
        { cwd, windowsHide: true, timeout: 6000 }).catch(() => {});
    }
    since = away ? undefined : until;
  }
  listen('at', (next) => {
    asked = true;
    told(undefined, !win.isFocused());
    place = next && { view: String(next.view), id: String(next.id), title: String(next.title).slice(0, 200) };
    if (place) place.key = JSON.stringify([place.view, place.id]);
  });
  win.on('focus', () => (since = Date.now()));
  win.on('blur', () => asked && told(undefined, true));
  const counting = setInterval(() => {
    if (!asked) return;
    const idle = powerMonitor.getSystemIdleTime();
    if (idle >= 180) {
      if (since) told(Math.max(since, Date.now() - idle * 1000), true);
    } else if (!since && win.isFocused()) since = Date.now();
    // What follows the last touch counts once there is another.
    else if (since && Date.now() - since > 300000) told(Math.max(since, Date.now() - idle * 1000));
  }, 15000);
  win.on('closed', () => clearInterval(counting));
  // Of the web only: a terminal shows text from anywhere, and other kinds start programs.
  listen('link', (url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url) && URL.canParse(url)) void system.openExternal(url);
  });
  listen('copy', (text) => {
    if (typeof text === 'string') clipboard.writeText(text);
  });
  invoke('folder', async (path) => {
    const folder = typeof path === 'string' && within(cwd, path);
    if (!folder || !statSync(folder).isDirectory()) throw Error('Not a folder of this project');
    const problem = await system.openPath(folder);
    if (problem) throw Error(problem);
  });
  invoke('paste', () => clipboard.readText());
  // Of the system, because a page beside the terminals would cover one of ours. Gives the place of the choice.
  invoke('menu', (labels, point) => {
    const items = labels.map((label, place) => ({ label, place })).filter(({ label }, i, all) =>
      label !== null || (i > 0 && all[i - 1].label !== null && all.slice(i).some((next) => next.label !== null)));
    return new Promise((resolve) => {
      const template = [];
      for (const { label, place } of items) {
        const entry = (text) => ({ label: text.replaceAll('&', '&&'), click: () => resolve(place) });
        if (label === null) template.push({ type: 'separator' });
        else if (Array.isArray(label)) {
          // [menu, label]: those of one menu stand after each other.
          const last = template.at(-1);
          if (last?.submenu && last.label === label[0]) last.submenu.push(entry(label[1]));
          else template.push({ label: label[0], submenu: [entry(label[1])] });
        } else if (typeof label === 'object') {
          // The keys are told here and heard by the page.
          const { text, keys, checked } = label;
          template.push({ ...entry(text), ...(keys && { accelerator: keys, registerAccelerator: false }),
            ...(checked !== undefined && { type: 'checkbox', checked }) });
        } else template.push(entry(label));
      }
      Menu.buildFromTemplate(template).popup({
        window: win,
        ...(point && { x: Math.round(point.x * wc.zoomFactor), y: Math.round(point.y * wc.zoomFactor) }),
        // Told before the choice is.
        callback: () => setTimeout(() => resolve(-1), 200),
      });
    });
  });
  listen('page', (id, url) => {
    if (!url) {
      pages.get(id)?.close();
      pages.delete(id);
    } else if (!pages.has(id) && /^http:\/\//i.test(url) && allowed(url)) {
      const page = browser(win, () => {}, true, link);
      pages.set(id, page);
      page.act('go', url);
    }
  });
  listen('layout', (side, id, rect) => {
    preview.layout(side);
    for (const [key, page] of pages) page.layout({ ...rect, width: key === id ? rect.width : 0 });
  });
  invoke('browser', preview.act);
  const askFile = async (message, buttons) => (await dialog.showMessageBox(win, {
    message, buttons, cancelId: 0, defaultId: 0, type: 'question',
  })).response;
  const files = require('./files.cjs').workspaceFiles(cwd, directory, notify, system, askFile, require('electron').safeStorage);
  invoke('files', files.request);
  invoke('file-question', askFile);
  let editing = false, checking = false;
  listen('editing', (dirty) => { editing = dirty; });
  listen('file-close', (allowed) => {
    checking = false;
    if (allowed && !editing) win.close();
  });
  win.once('closed', files.close);
  win.on('close', (event) => {
    if (asked) told(undefined, true);
    event.preventDefault();
    if (editing && !wc.isCrashed()) {
      if (!checking) notify({ type: 'file-close' });
      checking = true;
      return;
    }
    if (closing || ([...clients.values()].some((c) => c.foreground) && !confirmStop('all window sessions'))) return;
    closing = true;
    // Keep the Node event loop alive through native PTY exit callbacks.
    detachAll();
    const limit = setTimeout(() => win.destroy(), 3000);
    Promise.all([...exits]).then(() => {
      clearTimeout(limit);
      if (!win.isDestroyed()) win.destroy();
    });
  });
  wc.on('render-process-gone', detachAll);
  win.once('ready-to-show', () => win.show());
  win.loadFile(file);
  return win;
}
module.exports = { createWorkspace };
