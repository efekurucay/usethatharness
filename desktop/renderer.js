import {
  sessionPanes,
  active,
  finishedPanes,
  snapshot,
  source,
  focus,
  term,
  fitVisible,
  arrange,
  enterSpace,
  openPage,
  openPane,
  setup,
} from './panes.js';
import { ask } from './ask.js';
const api = window.workspace;
const $ = (id) => document.getElementById(id);
let frame,
  dragging = false,
  desiredWidth,
  data;
export { term };
function message(text, error = false) {
  $('state').textContent = $('state').title = text;
  $('state').classList.toggle('error', error);
}
const fail = (e) => message(e.message || String(e), true);
function layout() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    fitVisible();
    const rect = (id) => {
      const { x, y, width, height } = $(id).getBoundingClientRect();
      return {
        x: Math.round(x),
        y: Math.round(y),
        width: dragging || document.querySelector('dialog[open]') ? 0 : Math.floor(width),
        height: Math.floor(height),
      };
    };
    api.layout(rect('preview'), active?.page, rect('terminal'));
  });
}
function resize(width) {
  desiredWidth = width;
  const max = innerWidth - document.querySelector('aside').offsetWidth - 350;
  document.body.style.setProperty('--right', Math.min(max, Math.max(310, width ?? innerWidth * 0.32)) + 'px');
}
const mac = navigator.platform.startsWith('Mac');
document.body.classList.toggle('inset', mac && location.protocol === 'file:');
let collapsed;
function sizeWorkspace() {
  const fold = collapsed ?? innerWidth < 1050;
  document.body.classList.toggle('folded', fold);
  $('sidebar').setAttribute('aria-expanded', String(!fold));
  resize(desiredWidth);
}
window.onresize = sizeWorkspace;
sizeWorkspace();
$('sidebar').onclick = () => {
  collapsed = !document.body.classList.contains('folded');
  sizeWorkspace();
  term?.focus();
};
$('sidebar').title += mac ? ' (⌘B)' : ' (Ctrl+Alt+B)';
$('url').title = mac ? 'Address (⌘L)' : 'Address (Ctrl+Alt+L)';
for (const button of document.querySelectorAll('button[title]'))
  button.setAttribute('aria-label', button.title);
window.addEventListener(
  'keydown',
  (e) => {
    if (document.querySelector('dialog[open]')) return;
    if ((mac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.code === 'KeyP') {
      e.preventDefault();
      e.stopImmediatePropagation();
      $('commands').click();
      return;
    }
    if (e.getModifierState('AltGraph')) return;
    if (e.key === 'Escape' && e.target === $('url')) return term?.focus();
    if (!(mac ? e.metaKey : e.ctrlKey && e.altKey) || e.shiftKey || !['KeyB', 'KeyL'].includes(e.code))
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'KeyB') $('sidebar').click();
    else {
      panel(true);
      $('url').select();
    }
  },
  true,
);
const split = $('split');
split.ondblclick = () => {
  desiredWidth = undefined;
  sizeWorkspace();
};
split.onpointerdown = (e) => {
  split.setPointerCapture(e.pointerId);
  dragging = true;
  layout();
};
split.onpointermove = (e) => {
  if (dragging) resize(innerWidth - e.clientX);
};
split.onlostpointercapture = () => {
  dragging = false;
  layout();
  term?.focus();
};
split.onkeydown = (e) => {
  if (['ArrowRight', 'ArrowLeft'].includes(e.key))
    resize($('preview').offsetWidth + (e.key === 'ArrowRight' ? -24 : 24));
};
for (const dialog of document.querySelectorAll('dialog'))
  new MutationObserver(layout).observe(dialog, { attributeFilter: ['open'] });
const observer = new ResizeObserver(layout);
observer.observe($('terminal'));
observer.observe($('preview'));
new ResizeObserver(() => active?.tab.button.scrollIntoView({ block: 'nearest', inline: 'nearest' })).observe(
  $('tabs'),
);

function shellName(reserved) {
  let name = 'shell',
    i = 1;
  while (reserved.has(name)) name = 'shell-' + ++i;
  return name;
}
const openingShells = new Set();
function shell(direction) {
  const name = shellName(new Set([...data.terminals, ...Object.keys(data.actions), ...openingShells]));
  openingShells.add(name);
  return openPane(name, 'shell', direction).finally(() => openingShells.delete(name));
}
/** Opens a terminal: in a row one of its actions, elsewhere a shell. */
async function add() {
  const choices = rail?.choices();
  if (!choices) return shell();
  const menu = $('menu');
  menu.replaceChildren(
    ...choices.map(({ title, go }) => {
      const button = document.createElement('button');
      button.textContent = title;
      button.onclick = () => {
        menu.hidePopover();
        go();
      };
      return button;
    }),
  );
  if (!choices.length) menu.textContent = 'Everything of this row is open.';
  const { left, bottom } = $('new').getBoundingClientRect();
  menu.style.left = left + 'px';
  menu.style.top = bottom + 4 + 'px';
  menu.showPopover();
  menu.querySelector('button')?.focus();
}
/** What stands where terminals would, with what can be started there. */
function showEmpty(key) {
  const empty = $('empty');
  const row = rail?.enter(key);
  empty.querySelector('h1').textContent = row?.title ?? 'No terminal is open';
  empty.querySelector('p').textContent = row?.detail ?? '';
  const choices = row?.choices ?? [{ title: 'Open a shell', go: () => shell().catch(fail) }];
  empty.querySelector('.start').replaceChildren(
    ...choices.map(({ title, go }) => {
      const button = document.createElement('button');
      button.textContent = title;
      button.onclick = go;
      return button;
    }),
  );
  enterSpace(key);
}
const checking = new Set();
function checkButton(name, probe, report) {
  const key = report ? 'layout:' + name : name;
  const button = document.createElement('button');
  button.className = 'probe';
  button.textContent = 'Check';
  const target = probe?.url ?? 'layout ' + name;
  button.title = 'Check ' + target;
  button.setAttribute('aria-label', 'Check ' + name + ' readiness');
  button.onclick = async () => {
    if (checking.has(key)) return;
    checking.add(key);
    report?.replaceChildren();
    button.disabled = true;
    button.textContent = '…';
    try {
      const result = await api.verify(name, !!report);
      if (!button.isConnected) return;
      if (report) {
        report.textContent = [
          ...result.checks.map((c) => c.action + ' · ' + (c.ready ? 'Ready' : c.reason.replaceAll('_', ' '))),
          ...result.unchecked.map((action) => action + ' · No check'),
        ].join('\n');
      } else {
        const detail = result.status ? 'HTTP ' + result.status : 'No response';
        const reason = result.reason.replaceAll('_', ' ');
        message(name + ' · ' + detail + ' · ' + reason, !result.ready);
      }
      button.textContent = result.ready ? 'Ready' : 'Failed';
      button.classList.toggle('failed', !result.ready);
      button.title = 'Checked at ' + new Date().toLocaleTimeString() + ' · ' + target;
    } catch (e) {
      button.textContent = 'Check';
      if (button.isConnected) fail(e);
    } finally {
      button.disabled = false;
      checking.delete(key);
    }
  };
  return button;
}
function actionTitle(task) {
  return [task.description, task.cwd && 'Directory: ' + task.cwd, JSON.stringify(task.argv)]
    .filter(Boolean)
    .join('\n');
}
function row(name, task, live, label = name) {
  const line = document.createElement('div');
  line.dataset.name = name;
  line.className = 'row' + (active?.name === name && !active.done ? ' active' : '');
  const button = document.createElement('button');
  button.append(label);
  button.title = task ? actionTitle(task) : 'Attach ' + name;
  if (task && live)
    button.title =
      'Open existing session · ' + name + '\nConfigured action (not started again)\n' + button.title;
  button.onclick = () => (live ? openPane(name, 'attach') : start(name)).catch(fail);
  line.append(button);
  if (task?.ready) line.append(checkButton(name, task.ready));
  if (!task && !data.direct) {
    const stop = document.createElement('button');
    stop.title = 'Stop ' + name;
    stop.className = 'stop';
    stop.textContent = '×';
    stop.onclick = () => api.stop(name).then(refresh).catch(fail);
    line.append(stop);
  }
  return line;
}
/** Starts an action, after asking for what it needs. */
async function start(name, context) {
  const task = data.actions[context?.run ?? name];
  let inputs;
  if (task.inputs?.length) {
    if (!api.view) throw Error('Use Electron or the CLI for actions with inputs.');
    inputs = await ask(task.description, task.inputs);
    layout();
    if (!inputs) return;
  }
  return openPane(name, 'open', undefined, context, inputs);
}
const folded = new Set();
function renderActions({ panels, actions, terminals, layouts }) {
  const checks = $('layout-checks');
  checks.replaceChildren();
  for (const [name, panes] of Object.entries(layouts ?? {})) {
    if (!panes.some((p) => p.action && actions[p.action].ready)) continue;
    if (!checks.childElementCount) {
      const title = document.createElement('h3');
      title.textContent = 'Layout checks';
      checks.append(title);
    }
    const line = document.createElement('div');
    line.className = 'row';
    const report = document.createElement('output');
    const label = document.createElement('span');
    label.textContent = name;
    line.append(label, checkButton(name, null, report));
    checks.append(line, report);
  }
  const live = new Set(terminals);
  const grouped = new Set();
  const finished = finishedPanes();
  const sections = (panels || []).map(({ title, actions: names }) => {
    const group = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = title;
    group.open = !folded.has(title);
    group.ontoggle = () => {
      if (group.isConnected) group.open ? folded.delete(title) : folded.add(title);
    };
    group.append(heading);
    for (const name of names) {
      grouped.add(name);
      const running = live.has(name);
      const line = row(name, actions[name], running);
      const last = finished.get(name);
      const badge = document.createElement('button');
      badge.onclick = () => line.firstElementChild.click();
      badge.title = line.firstElementChild.title;
      badge.className = 'activity';
      if (running) {
        badge.textContent = 'Open';
      } else if (last) {
        badge.textContent = 'Exit ' + last.code;
        badge.title = 'Show output without running again';
        badge.onclick = () => focus(last);
        if (last.code !== 0) badge.classList.add('failed');
      } else badge.textContent = 'Run';
      line.append(badge);
      group.append(line);
    }
    return group;
  });
  $('panels').replaceChildren(...sections);
  const other = Object.entries(actions).filter(([name]) => !grouped.has(name));
  $('other').hidden = !other.length;
  $('actions').replaceChildren(...other.map(([n, t]) => row(n, t, live.has(n))));
}
function applyBrand({ app, initial, project }) {
  document.title = app?.title ?? project + ' · UTH';
  if (app) {
    const header = document.querySelector('#rail header');
    const label = document.createElement('strong');
    label.textContent = label.title = app.title;
    const logo = initial.logo ? new Image(22, 22) : header.querySelector('svg');
    if (initial.logo) {
      logo.alt = '';
      logo.src = initial.logo;
    }
    header.replaceChildren(logo, label);
    $('project').hidden = true;
  }
}
let rail, actionSnapshot;
let request = 0;
let arranging = false;
async function refresh() {
  if (arranging) return data;
  const seq = ++request;
  const version = rail?.version;
  const result = await api.list();
  if (seq !== request) return result;
  data = result;
  const { project, root, terminals, problem } = data;
  $('project').textContent = project;
  $('project').title = root;
  const labels = new Map(data.sessions?.map((s) => [s.name, s.rowId]));
  for (const p of sessionPanes()) if (p.context) labels.set(p.name, p.context.rowId);
  $('sessions').replaceChildren(...terminals.map((n) => row(n, null, true, labels.get(n))));
  // A session refresh must not replace the button awaiting a readiness result.
  const next = JSON.stringify([data.actions, data.layouts, data.panels, terminals,
    [...finishedPanes()].map(([name, pane]) => [name, pane.id, pane.code])]);
  if (next !== actionSnapshot) {
    renderActions(data);
    actionSnapshot = next;
  }
  rail?.update(data, version);
  if (palette.open) searchCommands();
  $('shell').onclick = () => shell().catch(fail);
  if (problem) message(problem, true);
  return data;
}
const initialHint = $('hint').textContent;
function reveal(show) {
  document.body.classList.toggle('closed', !show);
  $('toggle').setAttribute('aria-expanded', String(show));
  layout();
}
function panel(show) {
  reveal(show);
  if (!show) {
    $('hint').textContent = initialHint;
    api.browser('close').catch(fail);
    for (const key of ['reload', 'back', 'forward']) $(key).disabled = true;
    term?.focus();
  } else $('url').focus();
}
async function go(value) {
  const url = /^https?:\/\//i.test(value) ? value : 'http://' + value;
  reveal(true);
  $('url').value = url;
  $('url').blur();
  await api.browser('go', url);
  message(source());
}
$('save').onclick = async () => {
  $('save').disabled = true;
  try {
    await api.save(snapshot(document.body.classList.contains('closed') ? 0 : $('preview').offsetWidth));
    message('Saved · uth workspace desktop --restore');
  } catch (e) {
    fail(e);
  } finally {
    $('save').disabled = false;
  }
};
$('close').onclick = () => panel(false);
$('toggle').onclick = () => panel(document.body.classList.contains('closed'));
$('refresh').onclick = () => refresh().catch(fail);
for (const key of ['reload', 'back', 'forward']) $(key).onclick = () => api.browser(key).catch(fail);
document.querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  go($('url').value.trim()).catch(fail);
};
$('detect').onclick = () => {
  if (!term) return message('Select a terminal first.', true);
  const b = term.buffer.active;
  const lines = Array.from({ length: term.rows }, (_, i) =>
    b.getLine(b.length - term.rows + i)?.translateToString(true),
  );
  const url = lines.join('\n').match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/\s]|$)[^\s]*/)?.[0];
  if (!url) {
    $('hint').textContent =
      'No local URL in the visible terminal. Start your server or enter an address above.';
    $('url').focus();
    return message('No local URL found in the visible terminal.', true);
  }
  $('hint').textContent = 'Review the address above and press Enter to open it.';
  $('url').value = url;
  $('url').focus();
  $('url').select();
  message('Review the address and press Enter to open.');
};
const palette = $('palette');
const query = $('query');
const results = $('matches');
$('commands').querySelector('kbd').textContent = mac ? '⇧⌘P' : 'Ctrl Shift P';
function searchCommands() {
  const words = query.value.toLowerCase().split(/\s+/);
  results.replaceChildren();
  function add(label, kind, action, title = label) {
    const text = (kind + ' ' + label).toLowerCase();
    if (!words.every((word) => text.includes(word))) return;
    const button = document.createElement('button');
    const name = document.createElement('span');
    const type = document.createElement('small');
    name.textContent = label;
    type.textContent = kind;
    button.title = title;
    button.append(name, type);
    button.onclick = () => {
      palette.close();
      term?.focus();
      action();
    };
    results.append(button);
  }
  add('Open project in new window…', 'Project', () => api.project().catch(fail));
  for (const id of ['new', 'right', 'down', 'zoom', 'sidebar', 'toggle', 'save', 'refresh']) {
    const target = $(id);
    add(target.title, 'Workspace', () => target.click());
  }
  const ofRows = rail?.placed() ?? new Set();
  for (const name of data.terminals)
    if (!ofRows.has(name)) add(name, 'Session', () => openPane(name, 'attach').catch(fail));
  if (active && !active.page && !active.done && !data.direct) {
    const { name } = active;
    add('Stop ' + active.tab.button.textContent, 'Session', () => api.stop(name).then(refresh).catch(fail));
  }
  for (const { label, kind, go } of rail?.items() ?? []) add(label, kind, go);
  const live = new Set(data.terminals);
  for (const [name, action] of Object.entries(data.actions)) {
    if (!live.has(name)) add(name, 'Run', () => start(name).catch(fail), actionTitle(action));
    if (action.ready)
      add(name, 'Check', () => document.querySelector('.row[data-name="' + name + '"] .probe')?.click());
  }
  if (!results.firstElementChild) results.textContent = 'No matching commands';
  else results.firstElementChild.classList.add('selected');
}
$('commands').onclick = () => {
  if (!data) return;
  query.value = '';
  searchCommands();
  palette.showModal();
  layout();
  query.focus();
};
palette.onclose = layout;
query.oninput = searchCommands;
query.onkeydown = (e) => {
  const selected = results.querySelector('.selected');
  if (!selected) return;
  if (e.key === 'Enter') return selected.click();
  if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const next =
    e.key === 'ArrowUp'
      ? selected.previousElementSibling || results.lastElementChild
      : selected.nextElementSibling || results.firstElementChild;
  selected.classList.remove('selected');
  next.classList.add('selected');
  next.scrollIntoView({ block: 'nearest' });
};
async function load() {
  if (api.view) {
    const module = await import('./views.js');
    rail = module.createRail({ api, arrange, enterSpace, openPage, openPane, start, sessionPanes, focus, fail, showEmpty });
  }
  // Only the first list reply carries the requested layout and session.
  let starting = true, sessionsChanged = false;
  api.listen((m) => {
    if (m.type === 'session') rail?.event(m);
    if (m.type === 'detached') rail?.reload();
    if (m.type === 'navigation') {
      if (m.url && document.activeElement !== $('url')) $('url').value = m.url;
      $('back').disabled = !m.back;
      $('forward').disabled = !m.forward;
      $('reload').disabled = false;
    }
    if (m.type === 'error') message(m.text, true);
    if (m.type === 'sessions') {
      if (starting) sessionsChanged = true;
      else refresh().catch(fail);
    }
  });
  await refresh();
  applyBrand(data);
  $('other').open = !Object.keys(data.views ?? {}).length;
  setup({
    refresh,
    layout,
    direct: data.direct,
    hosted: data.hosted,
    report: message,
    fail,
    shell,
    add,
    onFocus: (pane) => rail?.focus(pane),
    onEmpty: (key) => showEmpty(key),
  });
  if (data.initial.url) await go(data.initial.url).catch(fail);
  const { session, layout: layoutName } = data.initial;
  const saved = data.initial.saved;
  if (saved || layoutName) {
    const plan = saved ? saved.panes : data.layouts?.[layoutName];
    if (!Array.isArray(plan)) throw Error('Layout unavailable: ' + layoutName);
    // Keep the first session snapshot until the plan finishes. Pane names are unique.
    arranging = true;
    document.body.inert = true;
    try {
      const opened = [];
      const reserved = new Set([...data.terminals, ...Object.keys(data.actions), ...plan.map((p) => p.name)]);
      for (const step of plan) {
        let name = saved ? step.name : (step.shell ?? step.action);
        const live = data.terminals.includes(name);
        if (saved && !live && Object.hasOwn(data.actions, name)) {
          name = shellName(reserved);
          reserved.add(name);
        }
        if (saved && step.place !== 'tab') focus(opened[step.target], false);
        const mode = live ? 'attach' : saved || step.shell ? 'shell' : 'open';
        const pane = await openPane(name, mode, step.place === 'tab' ? undefined : step.place);
        opened.push(pane);
        if (saved && step.place !== 'tab')
          pane.el.parentElement.style.setProperty('--ratio', step.ratio + '%');
      }
      if (saved) {
        if (saved.browser) {
          reveal(true);
          resize(saved.browser);
        }
        focus(opened[saved.focus]);
      }
    } finally {
      document.body.inert = false;
      arranging = false;
      term?.focus();
      await refresh();
    }
  } else {
    const name = session || 'shell';
    if (session && !data.terminals.includes(name) && !(data.direct && name === 'shell'))
      throw Error('Session not running: ' + name);
    await openPane(name, data.terminals.includes(name) ? 'attach' : 'shell');
  }
  starting = false;
  window.onfocus = () => refresh().catch(fail);
  if (sessionsChanged) await refresh();
}
load().catch((e) => {
  console.error(e);
  fail(e);
});
