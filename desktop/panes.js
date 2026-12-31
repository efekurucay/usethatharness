import { clean, createTerminal, resize } from './term.js';
import { icon, markOf } from './views.js';
import { sure } from './ask.js';
const api = window.workspace;
const $ = (id) => document.getElementById(id);
const host = $('terminal');
const pages = new Map();
let files;
export function connectFiles(controller) {
  files = controller;
}
export function fileTab(document) {
  const tab = newTab();
  tab.root.dataset.file = '';
  const el = element('div', 'viewer');
  tab.root.append(el);
  const pane = { tab, el, document, name: document.name, context: document.context, title: document.name.split('/').pop() };
  tab.first = tab.last = pane;
  tab.root.hidden = true;
  tab.button.dataset.name = document.name;
  tab.label.textContent = tab.button.title = pane.title;
  tab.mark.append(icon('file-icon'));
  arrange();
  tab.button.ondblclick = () => document.keep();
  return pane;
}
export function openPage(view, row, action) {
  const target = action ?? row;
  const space = JSON.stringify([view, row.id]);
  const page = action ? JSON.stringify([view, row.id, action.title]) : space;
  let pane = pages.get(page);
  if (!pane) {
    const tab = newTab();
    tab.root.dataset.page = '';
    const el = element('div', 'page');
    tab.root.append(el);
    pane = { page, space, tab, el };
    tab.first = tab.last = pane;
    pages.set(page, pane);
    api.page(page, target.page);
  }
  // Its server can have started again somewhere else.
  else if (pane.address !== target.page) {
    api.page(page);
    api.page(page, target.page);
  }
  pane.address = target.page;
  pane.name = target.title;
  focus(pane);
}
/** What belongs together: the terminals of one row, a page, or all that belong to no row. Its tabs are shown alone. */
export const spaceOf = ({ tab }) => {
  const context = tab.first?.context;
  return tab.first?.space ?? (context?.view ? JSON.stringify([context.view, context.rowId]) : '');
};
const tabs = new Set();
const lastIn = new Map();
let space = '';
let uses = 0;
/** Shows the tabs of what is in front, and of nothing else. */
function arrange() {
  for (const tab of tabs) tab.button.hidden = spaceOf(tab.last) !== space;
  const page = active?.page === space;
  $('tabs').hidden = $('new').hidden = !!page;
  $('place').hidden = !page;
  $('place').textContent = page ? active.name : '';
}
function leave() {
  if (!active) return;
  active.el.classList.remove('focused');
  active.tab.root.hidden = true;
  active.tab.button.classList.remove('current');
  active.tab.button.ariaSelected = 'false';
  active = term = null;
}
/** Shows what was used last of these, or what is known of them. */
export function enterSpace(key) {
  const last = lastIn.get(key);
  if (last && tabs.has(last.tab)) focus(last);
  else overview(key);
}
/** What stands where terminals would: what is known, and what can be started. */
export function overview(key = space) {
  leave();
  space = key;
  lastIn.delete(key);
  arrange();
  host.hidden = true;
  $('overview').hidden = false;
  $('about').classList.add('current');
  $('about').ariaSelected = 'true';
  report('');
  layout();
  onOverview(key);
}
const panes = new Map();
export let active;
export let term;
let refresh, layout, direct, hosted, report, titleOf, stateOf, again, onFocus, onOverview, onEnd, adds, rename;
function element(type, cls) {
  const el = document.createElement(type);
  el.className = cls;
  return el;
}
export function styleTerminals(options) {
  const terminals = new Set([...panes.values()].map((pane) => pane.term));
  if (pending?.term) terminals.add(pending.term);
  for (const terminal of terminals) terminal.options = options;
}
export function fitVisible() {
  if (!active) return;
  for (const pane of panes.values()) {
    if (pane.tab !== active.tab || !pane.el.clientWidth || !pane.el.clientHeight) continue;
    const size = pane.fit.proposeDimensions();
    if (!size || !pane.id || pane.done || pane.asked === size.cols + 'x' + size.rows) continue;
    pane.asked = size.cols + 'x' + size.rows;
    // The screen here changes when the terminal has, at the same place in its output.
    api.fit(pane.id, Math.max(2, size.cols), Math.max(2, size.rows));
  }
}
export function focus(pane, keyboard = true) {
  if (active?.tab !== pane.tab) leave();
  else active.el.classList.remove('focused');
  active = pane;
  term = pane.term;
  host.hidden = false;
  $('overview').hidden = true;
  $('about').classList.remove('current');
  $('about').ariaSelected = 'false';
  space = spaceOf(pane);
  const { tab } = pane;
  tab.last = pane;
  pane.used = ++uses;
  tab.root.hidden = false;
  tab.button.classList.add('current');
  tab.button.ariaSelected = 'true';
  tab.button.dataset.name = pane.name;
  if (!pane.document) pane.title = pane.page ? pane.name : titleOf(pane);
  tab.label.textContent = tab.button.title = pane.title;
  if (!pane.page) tab.mark.replaceChildren(icon(pane.document ? 'file-icon' : markOf(pane.context?.run ?? pane.name)));
  arrange();
  lastIn.set(space, pane);
  tab.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  pane.el.classList.add('focused');
  report('');
  if (hosted && pane.id) api.look(pane.id);
  layout();
  if (keyboard) term?.focus();
  if (keyboard) pane.document?.editor?.focus();
  onFocus(pane);
}
function newTab() {
  const root = element('div', 'tab');
  const button = element('div', 'tab-button');
  const [mark, label, close] = [element('i', ''), element('span', ''), element('button', 'close')];
  const tab = { root, button, mark, label };
  button.setAttribute('role', 'tab');
  button.tabIndex = 0;
  close.append(icon('cross'));
  close.title = 'Close';
  close.setAttribute('aria-label', 'Close tab');
  button.append(mark, label, close);
  button.onclick = () => focus(tab.last);
  button.onkeydown = (e) => {
    if (e.target === button && ['Enter', ' '].includes(e.key)) focus(tab.last);
  };
  const end = () => closePanes(inTab(tab)).catch(onError);
  close.onclick = (e) => {
    e.stopPropagation();
    end();
  };
  // Pressed with the wheel, as in a browser.
  button.onauxclick = (e) => {
    if (e.button === 1) end();
  };
  button.oncontextmenu = (e) => {
    e.preventDefault();
    tabMenu(tab, end).catch(onError);
  };
  tabs.add(tab);
  host.append(root);
  $('tabs').append(button);
  return tab;
}
const inTab = (tab) => tab.last?.document || tab.last?.page ? [tab.last] : [...panes.values()].filter((pane) => pane.tab === tab);
async function tabMenu(tab, end) {
  const pane = tab.last;
  focus(pane);
  if (pane.document) return files.menu(pane.name, pane.document.context, end);
  // It can have ended, or another can be in front, by the time something is chosen.
  const press = (id) => () => {
    if (panes.get(pane.id) !== pane) return;
    focus(pane);
    $(id).click();
  };
  const others = [...tabs].filter((one) => one !== tab && !one.button.hidden);
  const split = tab.root.querySelector('.group');
  const entries = [
    ...(pane.page ? [] : [['Rename…', () => rename(pane)], ['Split right', press('right')], ['Split down', press('down')]]),
    ...(split ? [[tab.root.classList.contains('zoom') ? 'Show all panes' : 'Show only this pane', press('zoom')]] : []),
    ...(pane.page ? [] : [[]]),
    ...(split ? [['Close pane', press('dismiss')]] : []),
    ['Close tab', end],
    ...(others.length ? [['Close other tabs', () => closePanes(others.flatMap(inTab)).catch(onError)]] : []),
  ];
  entries[await api.menu(entries.map(([label]) => label ?? null))]?.[1]();
}
/** What can be done with a terminal, where the pointer is. */
async function paneMenu(pane) {
  focus(pane);
  const { term } = pane;
  const selected = term.getSelection();
  const split = pane.tab.root.querySelector('.group');
  const act = (id) => () => {
    if (panes.get(pane.id) !== pane) return;
    focus(pane);
    $(id).click();
  };
  const entries = [
    ...(selected ? [[{ text: 'Copy', keys: 'CmdOrCtrl+C' }, () => {
      api.copy(selected);
      term.clearSelection();
    }]] : []),
    ...(pane.done ? [] : [[{ text: 'Paste', keys: 'CmdOrCtrl+V' }, async () => {
      const text = clean(await api.paste());
      if (text && !pane.done) term.paste(text);
    }]]),
    [],
    ['Rename…', () => rename(pane)],
    [{ text: 'Split right', keys: keys.right }, act('right')],
    [{ text: 'Split down', keys: keys.down }, act('down')],
    ...(split ? [[{ text: 'Zoom', keys: keys.zoom, checked: pane.tab.root.classList.contains('zoom') }, act('zoom')]] : []),
    [],
    [{ text: 'Send right-clicks to the program', checked: !!pane.clicks }, () => (pane.clicks = !pane.clicks)],
    [],
    [{ text: split ? 'Close pane' : 'Close', keys: keys.dismiss }, act('dismiss')],
  ];
  await entries[await api.menu(entries.map(([label]) => label ?? null))]?.[1]();
  if (active === pane && !document.querySelector('dialog[open]')) term.focus();
}
function divide(parent, el, direction) {
  const group = element('div', 'group ' + direction);
  const bar = element('div', 'divider');
  const horizontal = direction === 'right';
  bar.tabIndex = 0;
  bar.setAttribute('role', 'separator');
  bar.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal');
  parent.replaceWith(group);
  group.append(parent, bar, el);
  function ratio(percent) {
    group.style.setProperty('--ratio', Math.max(12, Math.min(88, percent)) + '%');
    layout();
  }
  bar.onpointerdown = (e) => bar.setPointerCapture(e.pointerId);
  bar.onpointermove = (e) => {
    if (!bar.hasPointerCapture(e.pointerId)) return;
    const r = group.getBoundingClientRect();
    ratio(100 * (horizontal ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height));
  };
  bar.ondblclick = () => ratio(50);
  bar.onkeydown = (e) => {
    const delta = { ArrowLeft: -4, ArrowUp: -4, ArrowRight: 4, ArrowDown: 4 }[e.key];
    if (delta) ratio((parseFloat(group.style.getPropertyValue('--ratio')) || 50) + delta);
  };
}
export function sessionPanes() {
  return panes.values();
}
export function finishedPanes() {
  return new Map([...panes.values()].filter((p) => p.done && (direct || hosted)).map((p) => [p.name, p]));
}
export function snapshot(browser) {
  if (pending || !panes.size || panes.size > 8) throw Error('Save a layout with 1–8 connected panes.');
  const steps = [];
  const byElement = new Map([...panes.values()].map((p) => [p.el, p]));
  let selected;
  // A split keeps its leftmost leaf as the target for subsequent splits.
  function visit(node, step) {
    const index = steps.length;
    steps.push(step);
    const branches = [];
    while (node.classList.contains('group')) {
      branches.push(node);
      node = node.firstElementChild;
    }
    const pane = byElement.get(node);
    step.name = pane.name;
    if (pane === active) selected = index;
    for (const group of branches) {
      visit(group.lastElementChild, {
        place: group.classList.contains('right') ? 'right' : 'down',
        target: index,
        ratio: Math.round(parseFloat(group.style.getPropertyValue('--ratio')) || 50),
      });
    }
  }
  for (const tab of host.children) {
    if (!tab.hasAttribute('data-page') && !tab.hasAttribute('data-file')) visit(tab.firstElementChild, { place: 'tab' });
  }
  if (new Set(steps.map((p) => p.name)).size !== steps.length)
    throw Error('Close duplicate terminal names before saving.');
  return { panes: steps, focus: selected ?? 0, browser };
}
let pending;
let onError;
let turn = Promise.resolve();
/** One after the other, so that a click while another opens is not lost. */
export function openPane(...what) {
  const opened = turn.then(() => open(...what));
  turn = opened.catch(() => {});
  return opened;
}
async function open(name, mode, direction, context, inputs) {
  const existing = [...panes.values()].find((p) => p.name === name && !p.done);
  if (existing) {
    focus(existing);
    return existing;
  }
  // What ended under this name gives way to what starts.
  const over = [...panes.values()].find((p) => p.name === name);
  if (over && !direction) remove(over);
  const target = direction && active?.term && active;
  if (target && (direction === 'right' ? target.el.clientWidth < 320 : target.el.clientHeight < 160)) {
    throw Error('Expand the terminal before splitting.');
  }
  const el = element('div', 'pane');
  const tab = target ? target.tab : newTab();
  const pane = { name, context, inputs, tab, el, queued: [], confirmed: mode === 'confirmed' };
  tab.first ??= pane;
  // The select reply and attached event can arrive in either order.
  const attached = new Promise((resolve) => {
    pane.connected = resolve;
  });
  pending = pane;
  try {
    if (target) target.tab.root.classList.remove('zoom');
    if (target) divide(target.el, el, direction);
    else tab.root.append(el);
    const { terminal, fit } = createTerminal({
      place: el,
      answered: hosted,
      link: (url) => api.link?.(url),
      input: (text) => {
        if (!pane.id) pane.queued.push(text);
        else if (!pane.done) api.input(pane.id, text);
      },
    });
    Object.assign(pane, { term: terminal, fit });
    files?.links(pane);
    fit.fit();
    el.onpointerdown = () => focus(pane, false);
    if (api.menu) {
      const ours = (e) => !pane.clicks || e.shiftKey;
      // Before xterm.js, which would tell the program.
      for (const type of ['mousedown', 'mouseup'])
        el.addEventListener(type, (e) => {
          if (e.button === 2 && ours(e)) e.stopPropagation();
        }, true);
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (ours(e)) paneMenu(pane).catch(onError);
      }, true);
    }
    el.onfocusin = () => {
      if (active !== pane) focus(pane, false);
    };
    focus(pane);
    // One that runs knows its row already.
    await api.select(name, mode, terminal.cols, terminal.rows, mode === 'attach' ? undefined : context, inputs);
    await attached;
  } catch (e) {
    remove(pane);
    throw e;
  } finally {
    pending = null;
  }
  await refresh();
  return pane;
}
export function remove(pane) {
  const { el, tab } = pane;
  const from = spaceOf(pane);
  const front = active === pane;
  if (pane.page) {
    api.page(pane.page);
    pages.delete(pane.page);
  } else if (pane.document) pane.document.dispose();
  else panes.delete(pane.id);
  pane.term?.dispose();
  tab.root.classList.remove('zoom');
  let next;
  const parent = el.parentElement;
  if (parent === tab.root) {
    tab.button.remove();
    tab.root.remove();
    tabs.delete(tab);
    if (front) active = term = null;
  } else {
    const other = parent.firstElementChild === el ? parent.lastElementChild : parent.firstElementChild;
    parent.replaceWith(other);
    next = [...panes.values()].find((p) => other.contains(p.el));
    if (tab.last === pane) tab.last = next;
  }
  // What was used before it.
  next ??= [...tabs].map((t) => t.last).filter((p) => p && spaceOf(p) === from).sort((a, b) => b.used - a.used)[0];
  if (lastIn.get(from) === pane) {
    if (next) lastIn.set(from, next);
    else lastIn.delete(from);
  }
  if (!front) return arrange();
  if (next) focus(next);
  else if (pane.page === from) enterSpace('');
  else overview(from);
}
const SHELL = /^(shell(-\d+)?|powershell|pwsh|bash|zsh)$/;
/** A prompt with nothing after it has nothing to lose. What tells its state, as Claude does, has. */
function rests({ term, name, context }) {
  if (!SHELL.test(context?.run ?? name) || stateOf(name) !== 'unknown') return false;
  const b = term.buffer.active;
  if (b.type !== 'normal') return false;
  let at = b.baseY + b.cursorY;
  let line = b.getLine(at)?.translateToString(true) ?? '';
  while (b.getLine(at)?.isWrapped) line = b.getLine(--at).translateToString() + line;
  // Not a progress of 50%.
  return (hosted ? /^PS [^>]*>\s*$/ : /(^|[^\d])[$%#]\s*$/).test(line);
}
/** Closing ends what runs. The window itself can be closed and everything goes on. */
export async function closePanes(list) {
  if (pending) return;
  const busy = list.filter((p) => p.term && !p.done && !rests(p));
  // Without a host the main process asks for each.
  if (busy.length && !direct) {
    const what = busy.length > 1 ? busy.length + ' terminals' : busy[0].title;
    if (!(await sure('Close ' + what + '?', 'What runs in it is stopped. To keep it running, close the window instead.', 'Close')))
      return layout();
  }
  if (files && !(await files.beforeClose(list))) return;
  for (const pane of list) if (pane.document) remove(pane);
  list = list.filter((p) => !p.document);
  if (!list.length) return;
  const gone = [];
  try {
    for (const pane of list) {
      if (!pane.page && panes.get(pane.id) !== pane) continue;
      // Something was started in it since.
      if (!direct && !pane.page && !pane.done && !busy.includes(pane) && !rests(pane)) continue;
      if (!pane.page && !(await api.remove(pane.id))) break;
      gone.push(pane);
      if (!pane.page && !direct && (hosted || !pane.confirmed))
        await api.stop(pane.name).catch((e) => {
          if (!pane.done) throw e;
        });
    }
  } finally {
    // First known to be gone, so that what comes to the front does not offer to go to it.
    try {
      await refresh();
    } finally {
      for (const pane of gone) if (pane.page || panes.has(pane.id)) remove(pane);
    }
  }
}
async function closePane() {
  if (active) await closePanes([active]);
}
function cover(pane) {
  pane.cover = element('div', 'cover');
  const said = element('p', '');
  said.textContent = pane.title + '…';
  const show = element('button', 'link');
  show.textContent = 'Show details';
  show.onclick = () => {
    pane.cover.remove();
    if (active === pane) pane.term.focus();
  };
  pane.cover.append(said, show);
  pane.el.append(pane.cover);
}
/** Under what has ended: how, and what can be done now. */
function ended(pane) {
  pane.cover?.remove();
  const bar = element('div', 'ended');
  const said = element('span', pane.code ? 'failed' : '');
  said.textContent = pane.code ? 'Ended with code ' + pane.code : 'Ended';
  const [run, close] = [element('button', ''), element('button', '')];
  run.textContent = 'Run again';
  run.onclick = () => {
    remove(pane);
    again(pane);
  };
  close.textContent = 'Close';
  close.onclick = () => closePanes([pane]).catch(onError);
  bar.append(said, run, close);
  pane.el.append(bar);
  layout();
}
function cycle(tabs, step) {
  if (pending || !(tabs || active)) return;
  const list = tabs ? [...$('tabs').children].filter((button) => !button.hidden) : [...active.tab.root.querySelectorAll('.pane')];
  if (!list.length) return;
  const index = list.indexOf(tabs ? $('tabs').querySelector('.current') : active.el);
  const next = list[(index + step + list.length) % list.length];
  if (tabs) next.click();
  else focus([...panes.values()].find((p) => p.el === next));
}
const mac = navigator.platform.startsWith('Mac');
const keys = mac
  ? { right: 'Cmd+D', down: 'Cmd+Shift+D', new: 'Cmd+T', dismiss: 'Cmd+W', zoom: 'Cmd+Shift+Enter' }
  : { right: 'Ctrl+Shift+O', down: 'Ctrl+Shift+E', new: 'Ctrl+Shift+T', dismiss: 'Ctrl+Shift+X', zoom: 'Ctrl+Shift+Z' };
export function setup(options) {
  ({ refresh, layout, direct, hosted, report, titleOf, stateOf, again, onFocus, onOverview, onEnd, adds, rename } = options);
  onError = options.fail;
  $('about').onclick = () => overview();
  $('tabs').onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const visible = [...$('tabs').children].filter((tab) => !tab.hidden);
    const index = visible.indexOf(event.target.closest('[role=tab]'));
    const next = visible[(index + (event.key === 'ArrowLeft' ? -1 : 1) + visible.length) % visible.length];
    event.preventDefault();
    next.click();
    next.focus();
  };
  function bind(id, action) {
    const b = $(id);
    b.title += ' (' + keys[id].replace('Cmd+', '⌘') + ')';
    b.onclick = () => action().catch(options.fail);
  }
  bind('right', () => options.shell('right'));
  bind('down', () => options.shell('down'));
  bind('new', options.add);
  bind('dismiss', closePane);
  bind('zoom', async () => {
    if (!active || !active.tab.root.querySelector('.group')) return;
    active.tab.root.classList.toggle('zoom');
    layout();
    term.focus();
  });
  const pressed = { KeyO: 'right', KeyE: 'down', KeyT: 'new', KeyW: 'dismiss', KeyX: 'dismiss', KeyZ: 'zoom' };
  window.addEventListener(
    'keydown',
    (e) => {
      if (!$('appearance').hidden || $('palette').open || e.target === $('url') || !(mac ? e.metaKey : e.ctrlKey && (e.altKey || (e.shiftKey && Object.hasOwn(pressed, e.code))))) return;
      if (document.querySelector('dialog[open]')) return;
      // AltGr is told as Ctrl and Alt together: on a Turkish keyboard this is how ~ is typed.
      if (e.getModifierState('AltGraph')) return;
      const key = e.code;
      const id = !mac && !e.altKey ? pressed[key] : {
        KeyD: e.shiftKey ? 'down' : 'right',
        KeyT: 'new',
        KeyW: 'dismiss',
        Enter: e.shiftKey ? 'zoom' : null,
      }[key];
      if (!id && !['BracketLeft', 'BracketRight'].includes(key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (id) $(id).click();
      else cycle(e.shiftKey, key === 'BracketLeft' ? -1 : 1);
    },
    true,
  );
  api.listen((m) => {
    if (m.type === 'attached' && pending?.name === m.name) {
      pending.id = m.id;
      panes.set(m.id, pending);
      if (hosted && options.confirmed(pending)) pending.confirmed = true;
      if (pending.confirmed || (hosted && adds(pending))) cover(pending);
      for (const text of pending.queued) api.input(m.id, text);
      pending.queued.length = 0;
      pending.connected();
      if (active === pending) focus(pending);
    }
    const p = panes.get(m.id);
    if (!p) return;
    if (m.type === 'data') {
      p.heard = Date.now();
      p.term.write(m.text, () => api.ack(m.id, m.mark));
    }
    // After what was written before it has been read.
    if (m.type === 'size') p.term.write('', () => resize(p.term, m.cols, m.rows));
    if (m.type === 'detached') {
      p.done = true;
      p.code = m.exitCode;
      if (p.code === 0 && (SHELL.test(p.context?.run ?? p.name) || onEnd(p) || p.confirmed)) {
        remove(p);
        // The host keeps what has ended until it is told.
        if (hosted) api.stop(p.name).catch(() => {});
      } else ended(p);
      refresh().catch(options.fail);
    }
  });
}
