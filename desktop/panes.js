import { createTerminal, resize } from './term.js';
const api = window.workspace;
const $ = (id) => document.getElementById(id);
const host = $('terminal');
const pages = new Map();
export function openPage(view, row) {
  const page = JSON.stringify([view, row.id]);
  let pane = pages.get(page);
  if (!pane) {
    const tab = newTab();
    tab.root.dataset.page = '';
    const el = element('div', 'page');
    tab.root.append(el);
    pane = { page, tab, el };
    pages.set(page, pane);
    api.page(page, row.page);
  }
  pane.name = row.title;
  focus(pane);
}
const panes = new Map();
export let active;
export let term;
let refresh, layout, direct, hosted, report, onFocus;
function element(type, cls) {
  const el = document.createElement(type);
  el.className = cls;
  return el;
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
  active?.el.classList.remove('focused');
  if (active && active.tab !== pane.tab) {
    active.tab.root.hidden = true;
    active.tab.button.classList.remove('current');
  }
  active = pane;
  term = pane.term;
  const { tab } = pane;
  tab.last = pane;
  tab.root.hidden = false;
  tab.button.classList.add('current');
  tab.button.textContent = tab.button.title = pane.context
    ? pane.context.rowId + ' · ' + pane.context.run
    : pane.name;
  tab.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  pane.el.classList.add('focused');
  for (const row of document.querySelectorAll('.row'))
    row.classList.toggle('active', row.dataset.name === pane.name && !pane.done);
  report(pane.page ? '' : pane.done ? 'Exit ' + pane.code : source());
  if (hosted && pane.id) api.look(pane.id);
  layout();
  if (keyboard) term?.focus();
  onFocus(pane);
}
export const source = () => (hosted ? 'Goes on without this window' : direct ? 'Ends with this window' : 'tmux');
function newTab() {
  const root = element('div', 'tab');
  const button = element('button', 'tab-button');
  const tab = { root, button };
  button.onclick = () => focus(tab.last);
  host.append(root);
  $('tabs').append(button);
  return tab;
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
    if (!tab.hasAttribute('data-page')) visit(tab.firstElementChild, { place: 'tab' });
  }
  if (new Set(steps.map((p) => p.name)).size !== steps.length)
    throw Error('Close duplicate terminal names before saving.');
  return { panes: steps, focus: selected ?? 0, browser };
}
let pending;
let turn = Promise.resolve();
/** One after the other, so that a click while another opens is not lost. */
export function openPane(...what) {
  const opened = turn.then(() => open(...what));
  turn = opened.catch(() => {});
  return opened;
}
async function open(name, mode, direction, context, inputs) {
  const existing = [...panes.values()].find((p) => p.name === name && !p.done);
  if (existing) return focus(existing);
  const target = direction && !active?.page && active;
  if (target && (direction === 'right' ? target.el.clientWidth < 320 : target.el.clientHeight < 160)) {
    throw Error('Expand the terminal before splitting.');
  }
  const el = element('div', 'pane');
  const tab = target ? target.tab : newTab();
  const pane = { name, context, tab, el, queued: [] };
  // The select reply and attached event can arrive in either order.
  const attached = new Promise((resolve) => {
    pane.connected = resolve;
  });
  pending = pane;
  try {
    if (target) target.tab.root.classList.remove('zoom');
    if (target) divide(target.el, el, direction);
    else tab.root.append(el);
    if (active && active.tab !== tab) active.tab.root.hidden = true;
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
    fit.fit();
    el.onpointerdown = () => focus(pane, false);
    el.onfocusin = () => {
      if (active !== pane) focus(pane, false);
    };
    focus(pane);
    await api.select(name, mode, terminal.cols, terminal.rows, context, inputs);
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
function remove(pane) {
  const { el, tab } = pane;
  if (pane.page) {
    api.page(pane.page);
    pages.delete(pane.page);
  } else panes.delete(pane.id);
  pane.term?.dispose();
  tab.root.classList.remove('zoom');
  let next;
  const parent = el.parentElement;
  if (parent === tab.root) {
    tab.button.remove();
    tab.root.remove();
  } else {
    const other = parent.firstElementChild === el ? parent.lastElementChild : parent.firstElementChild;
    parent.replaceWith(other);
    next = [...panes.values()].find((p) => other.contains(p.el));
  }
  next ??= [...panes.values()].at(-1) ?? [...pages.values()].at(-1);
  if (next) focus(next);
  else {
    active = term = null;
    report('Use + to open a terminal');
  }
}
async function closePane() {
  if (!active || pending) return;
  const pane = active;
  if (pane.page) return remove(pane);
  if (await api.remove(pane.id)) {
    remove(pane);
    await refresh();
  }
}
function cycle(tabs, step) {
  if (!active || pending) return;
  const list = tabs ? [...$('tabs').children] : [...active.tab.root.querySelectorAll('.pane')];
  if (!list.length) return;
  const index = list.indexOf(tabs ? active.tab.button : active.el);
  const next = list[(index + step + list.length) % list.length];
  if (tabs) next.click();
  else focus([...panes.values()].find((p) => p.el === next));
}
export function setup(options) {
  ({ refresh, layout, direct, hosted, report, onFocus } = options);
  const mac = navigator.platform.startsWith('Mac');
  const prefix = mac ? '⌘' : 'Ctrl+Alt+';
  function bind(id, shortcut, action) {
    const b = $(id);
    b.title += ' (' + prefix + shortcut + ')';
    b.onclick = () => action().catch(options.fail);
  }
  bind('right', 'D', () => options.shell('right'));
  bind('down', 'Shift+D', () => options.shell('down'));
  bind('new', 'T', () => options.shell());
  bind('dismiss', 'W', closePane);
  bind('zoom', 'Shift+Enter', async () => {
    if (!active || !active.tab.root.querySelector('.group')) return;
    active.tab.root.classList.toggle('zoom');
    layout();
    term.focus();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if ($('palette').open || e.target === $('url') || !(mac ? e.metaKey : e.ctrlKey && e.altKey)) return;
      // AltGr is told as Ctrl and Alt together: on a Turkish keyboard this is how ~ is typed.
      if (e.getModifierState('AltGraph')) return;
      const key = e.code;
      const id = {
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
      for (const text of pending.queued) api.input(m.id, text);
      pending.queued.length = 0;
      pending.connected();
      focus(pending);
    }
    const p = panes.get(m.id);
    if (!p) return;
    if (m.type === 'data') {
      p.term.write(m.text, () => api.ack(m.id, m.mark));
    }
    // After what was written before it has been read.
    if (m.type === 'size') p.term.write('', () => resize(p.term, m.cols, m.rows));
    if (m.type === 'detached') {
      p.done = true;
      p.code = m.exitCode;
      if (direct || hosted) p.term.writeln('\r\nExit ' + m.exitCode);
      if (active === p) report(direct || hosted ? 'Exit ' + m.exitCode : 'Detached');
      refresh().catch(options.fail);
    }
  });
}
