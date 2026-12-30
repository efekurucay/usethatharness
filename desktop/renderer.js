import {
  sessionPanes,
  connectFiles,
  active,
  finishedPanes,
  snapshot,
  focus,
  term,
  styleTerminals,
  fitVisible,
  enterSpace,
  overview,
  spaceOf,
  openPage,
  openPane,
  setup,
} from './panes.js';
import { ask, confirmAction } from './ask.js';
import { terminalStyle } from './term.js';
import { labelStatus, createRail, markOf, icon } from './views.js';
const api = window.workspace;
const $ = (id) => document.getElementById(id);
document.documentElement.classList.toggle('electron', !!api.appearance);
let frame,
  dragging = false,
  desiredWidth,
  told,
  data;
export { term };
function message(text, error = false) {
  $('state').textContent = $('state').title = text;
  $('state').classList.toggle('error', error);
  document.querySelector('footer').hidden = !text;
  // What went well says so for a moment. What did not, stays until something else happens.
  clearTimeout(told);
  if (text && !error) told = setTimeout(message, 4000, '');
}
const fail = (e) => message(e.message || String(e), true);
function layout() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    fitVisible();
    const rect = (id) => {
      const { x, y, width, height } = $(id).getBoundingClientRect();
      const hidden = dragging || document.querySelector('dialog[open]');
      if (api.appearance) return { x, y, width: hidden ? 0 : width, height };
      return {
        x: Math.round(x),
        y: Math.round(y),
        width: hidden ? 0 : Math.floor(width),
        height: Math.floor(height),
      };
    };
    api.layout(rect('preview'), active?.page, rect('terminal'));
  });
}
function resize(width) {
  desiredWidth = width;
  const max = innerWidth - $('apps').offsetWidth - document.querySelector('aside').offsetWidth - 350;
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
    if (!$('appearance').hidden || !$('inbox').hidden) return;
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
/** Opens a shell where the person is: in the folder of the row in front, or of the project. */
function shell(direction, context = rail?.about()?.context) {
  const name = shellName(new Set([...data.terminals, ...Object.keys(data.actions), ...openingShells]));
  openingShells.add(name);
  return openPane(name, 'shell', direction, context).finally(() => openingShells.delete(name));
}
/** What can be started here. In the project: what needs no row, and is not in a panel or the button of a view. */
function choices() {
  const at = rail?.about();
  const live = new Set(data.terminals);
  const elsewhere = new Set([
    ...(data.panels ?? []).flatMap(({ actions }) => actions),
    ...Object.values(data.views ?? {}).map(({ add }) => add),
  ]);
  const offers =
    at?.offers ??
    Object.entries(data.actions)
      .filter(([name, { row }]) => !row && !elsewhere.has(name))
      .map(([name, { description }]) => ({
        title: description,
        mark: markOf(name),
        runs: live.has(name),
        go: () => (live.has(name) ? openPane(name, 'attach') : start(name)).catch(fail),
      }));
  if (at && (at.row.page || !at.row.cwd)) return offers;
  return [...offers, { title: 'Shell', mark: 'prompt', go: () => shell().catch(fail) }];
}
async function add() {
  const list = choices().filter(({ runs }) => !runs);
  if (list.length < 2 || !api.menu) return list.at(-1)?.go();
  const { left, bottom } = $('new').getBoundingClientRect();
  list[await api.menu(list.map(({ title }) => title), { x: left, y: bottom + 4 })]?.go();
}
function titleOf({ name, context }, tabs) {
  if (context?.title) return context.title;
  if (!/^shell(-\d+)?$/.test(name)) return data.actions[context?.run ?? name]?.description ?? name;
  // Counted among the tabs beside it.
  const beside = new Set([...tabs].filter(({ button }) => !button.hidden).map(({ label }) => label.textContent));
  let title = 'Shell',
    i = 1;
  while (beside.has(title)) title = 'Shell ' + ++i;
  return title;
}
let drawn, files;
/** What stands where terminals would: what is known, and what can be started there. */
function drawOverview() {
  const page = $('overview');
  if (page.hidden || !data) return;
  const row = rail?.about()?.row;
  const list = choices();
  const { cwd, facts = [], links = [], needs, title = data.app?.title ?? data.project } = row ?? {};
  const about = row ? [row.id !== title && !row.detail.includes(row.id) && row.id, row.detail].filter(Boolean).join(' · ') : data.root;
  const next = JSON.stringify([rail?.about()?.context, title, about, row?.status, needs, facts, links, row?.copy, cwd, list, row?.actions.map(a => a.page)]);
  if (next === drawn && page.childElementCount) return;
  drawn = next;
  const make = (tag, text, className = '') => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    node.className = className;
    return node;
  };
  const body = make('div');
  const detail = make('p', about);
  labelStatus(detail, row?.status);
  body.append(detail, make('h1', title));
  if (needs) body.append(make('p', needs, 'needs'));
  const starts = make('div', null, 'start');
  for (const { title, mark, runs, go } of list) {
    const button = make('button', null, runs ? 'runs' : '');
    if (mark) button.append(icon(mark));
    button.append(title);
    if (runs) button.title = 'Running. Shows its tab';
    button.onclick = go;
    starts.append(button);
  }
  body.append(starts);
  if (facts.length) {
    const table = make('dl');
    for (const { title, text, url, state } of facts) {
      const value = make('dd', url ? null : text);
      if (state) value.dataset.state = state;
      if (url) {
        const link = make('button', text, 'link');
        link.title = url;
        link.onclick = () => api.link(url);
        value.append(link);
      }
      const item = row.copy?.find(copy => copy.title === title);
      if (item) {
        const send = make('button', 'Copy / Paste...', 'link');
        send.onclick = () => {
          const { left, bottom } = send.getBoundingClientRect();
          rail.share(rail.about().context.view, row, item, { x: left, y: bottom + 4 }).catch(fail);
        };
        value.append(' ', send);
      }
      table.append(make('dt', title), value);
    }
    body.append(table);
  }
  const ways = make('div', null, 'ways');
  for (const { title, url } of links) {
    const button = make('button', title, 'link');
    button.title = url;
    button.onclick = () => api.link(url);
    ways.append(button);
  }
  if (cwd && api.folder) {
    const button = make('button', 'Open folder', 'link');
    button.onclick = () => api.folder(cwd).catch(fail);
    ways.append(button);
  }
  if (row && !row.page && api.copy) {
    const button = make('button', 'Copy…', 'link');
    button.onclick = () => {
      const { left, bottom } = button.getBoundingClientRect();
      rail.copy(row, { x: left, y: bottom + 4 }).catch(fail);
    };
    ways.append(button);
  }
  if (ways.childElementCount) body.append(ways);
  page.replaceChildren(body);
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
async function check(name) {
  const { ready, status, reason } = await api.verify(name, false);
  message([name, status ? 'HTTP ' + status : 'No response', reason.replaceAll('_', ' ')].join(' · '), !ready);
}
function actionTitle(task) {
  return [task.description, task.cwd && 'Directory: ' + task.cwd, JSON.stringify(task.argv)]
    .filter(Boolean)
    .join('\n');
}
function row(name, task, live, label = name) {
  const line = document.createElement('div');
  line.dataset.name = name;
  line.className = 'row';
  const button = document.createElement('button');
  button.append(label);
  button.title = task ? actionTitle(task) : 'Attach ' + name;
  if (task && live)
    button.title =
      'Open existing session · ' + name + '\nConfigured action (not started again)\n' + button.title;
  button.onclick = () => (live ? openPane(name, 'attach') : start(name)).catch(fail);
  line.append(button);
  if (task?.ready) line.append(checkButton(name, task.ready));
  return line;
}
/** Starts an action, after asking for what it needs. */
async function start(name, context, inputs) {
  const task = data.actions[context?.run ?? name];
  if (task.confirm) {
    if (!api.confirm) throw Error('Use Electron for actions with confirmation.');
    if (!(await confirmAction(task.description, () => api.confirm(name, context)))) return;
  }
  if (!inputs && task.inputs?.length) {
    if (!api.view) throw Error('Use Electron or the CLI for actions with inputs.');
    inputs = await ask([task.description, task.row && context?.rowId].filter(Boolean).join(' '), task.inputs);
    layout();
    if (!inputs) return;
  }
  if (files && context && !(await files.beforeAction(context))) return;
  return openPane(name, task.confirm ? 'confirmed' : 'open', undefined, context, inputs);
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
}
function applyBrand({ app, initial, project }) {
  document.title = app?.title ?? project + ' · UTH';
  if (app) {
    const label = document.createElement('strong');
    label.textContent = label.title = app.title;
    if (initial.logo) {
      const logo = new Image(26, 26);
      logo.alt = '';
      logo.src = initial.logo;
      $('logo').replaceChildren(logo);
    }
    document.querySelector('#rail header').replaceChildren(label);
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
  drawOverview();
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
  message('');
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
  const typed = !!query.value.trim();
  results.replaceChildren();
  function add(label, kind, action, title = label) {
    const text = (kind + ' ' + label + ' ' + title).toLowerCase();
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
  // Places first. What can be done waits until it is asked for, but for what is in front.
  const items = rail?.items() ?? [];
  for (const { label, kind, go } of items.filter(({ place }) => place)) add(label, kind, go);
  if (api.appearance) add('Appearance', 'Settings', showAppearance);
  const ofRows = rail?.placed() ?? new Set();
  for (const name of data.terminals)
    if (!ofRows.has(name)) add(data.actions[name]?.description ?? name, 'Go to', () => openPane(name, 'attach').catch(fail), name);
  for (const { label, kind, go, title, here, place } of items) if (!place && (here || typed)) add(label, kind, go, title);
  if (!typed && rail) return mark();
  const live = new Set(data.terminals);
  for (const [name, action] of Object.entries(data.actions)) {
    if (action.row) continue;
    if (!live.has(name)) add(action.description, 'Start', () => start(name).catch(fail), name + '\n' + actionTitle(action));
    if (action.ready) add(name, 'Check', () => check(name).catch(fail));
  }
  for (const id of ['new', ...(term ? ['right', 'down', 'dismiss'] : []), 'sidebar', 'toggle', 'save', 'refresh']) {
    const target = $(id);
    add(target.title, 'Window', () => target.click());
  }
  add('Open another project…', 'Window', async () => {
    if (!files || await files.guard()) await api.project().catch(fail);
  });
  mark();
}
function mark() {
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
let remember = () => {};
function showAppearance() {
  rail.enter('appearance').catch(fail);
  $('appearance').querySelector('select').focus({ preventScroll: true });
}
function settings(key) {
  const own = key === 'appearance';
  const project = Object.values(data.views ?? {}).find((view) => view.icon === 'settings');
  const tabs = project && (own || data.views[rail.about()?.context.view] === project);
  $('appearance').hidden = !own;
  const inbox = key === 'notifications';
  $('inbox').hidden = !inbox;
  document.body.classList.toggle('preferences', own || inbox);
  $('settings-tabs').hidden = !tabs;
  if (own || inbox) $('overview').hidden = true;
  if (tabs) {
    $('project-tab').firstChild.textContent = project.title;
    for (const tab of $('settings-tabs').children) {
      const selected = (tab === $('appearance-tab')) === own;
      tab.ariaSelected = String(selected);
      tab.tabIndex = selected ? 0 : -1;
    }
  }
  layout();
}
async function setupAppearance() {
  const panel = $('appearance');
  const light = matchMedia('(prefers-color-scheme: light)');
  let current, palette;
  function apply(value) {
    const redraw = palette !== light.matches || current?.fontSize !== value.fontSize ||
      current?.fontFamily !== value.fontFamily || current?.cursorBlink !== value.cursorBlink;
    current = value;
    palette = light.matches;
    document.documentElement.dataset.accent = value.accent;
    document.body.classList.toggle('compact', value.density === 'Compact');
    for (const field of panel.querySelectorAll('[name]')) {
      if (field.type === 'checkbox') field.checked = value[field.name];
      else if (field.value !== String(value[field.name])) field.value = value[field.name];
    }
    layout();
    if (!redraw) return;
    const options = terminalStyle(value, palette);
    document.body.style.setProperty('--code-size', options.fontSize + 'px');
    document.body.style.setProperty('--code-font', options.fontFamily);
    styleTerminals(options);
    $('sample').style.fontFamily = options.fontFamily;
    $('sample').style.fontSize = value.fontSize + 'px';
    $('sample').classList.toggle('blink', value.cursorBlink);
  }
  light.onchange = () => current && apply(current);
  $('settings-button').onclick = showAppearance;
  $('appearance-tab').onclick = () => rail.enter('appearance').catch(fail);
  $('settings-tabs').onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const next = $('settings-tabs').querySelector('[aria-selected=false]');
      next.focus();
      next.click();
    }
  };
  const save = (change) => api.appearance(change).catch((error) => {
    apply(current);
    fail(error);
  });
  $('reset-look').onclick = () => save(null);
  panel.oninput = ({ target }) => {
    if (!target.validity.valid) return;
    const value = target.type === 'checkbox' ? target.checked :
      target.type === 'number' ? target.valueAsNumber : target.value;
    save({ [target.name]: value });
  };
  panel.onfocusout = ({ target }) => {
    if (target.validity && !target.validity.valid) target.value = current[target.name];
  };
  api.listen((m) => {
    if (m.type === 'appearance') apply(m.value);
  });
  apply(await api.appearance());
}
async function load() {
  if (api.appearance) await setupAppearance();
  if (api.view) {
    rail = createRail({ api, enterSpace, openPage, openPane, shell, start, sessionPanes, focus, fail,
      changed() {
        drawOverview();
        files?.select(rail.about()?.context ?? active?.context);
      },
    });
  }
  // Only the first list reply carries the requested layout and session.
  let starting = true, sessionsChanged = false;
  api.listen((m) => {
    if (m.type === 'session') rail?.event(m);
    if (m.type === 'detached') rail?.reload();
    if (m.type === 'show-preview') reveal(true);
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
  setup({
    refresh,
    layout,
    direct: data.direct,
    hosted: data.hosted,
    report: message,
    fail,
    shell,
    add,
    titleOf,
    stateOf: (name) => rail?.stateOf(name) ?? 'unknown',
    again: ({ name, context, inputs }) =>
      (/^shell(-\d+)?$/.test(name) ? shell(undefined, context) : start(name, context, inputs)).catch(fail),
    onFocus(pane) {
      document.body.classList.toggle('paged', !!rail?.wide(spaceOf(pane)));
      rail?.focus(pane);
      settings(spaceOf(pane));
      remember(spaceOf(pane));
    },
    onOverview(key) {
      document.body.classList.toggle('paged', rail?.wide(key) ?? false);
      rail?.at(key);
      settings(key);
      if (key !== 'appearance' && key !== 'notifications') remember(key);
      drawOverview();
    },
    confirmed: ({ name, context }) => !!data.actions[context?.run ?? name]?.confirm,
    adds: ({ name, context }) => !!rail?.adds(context?.run ?? name),
    onEnd: ({ name, context }) => !!rail?.added(context?.run ?? name),
  });
  if (api.files) {
    const { createFiles } = await import('./files.js');
    files = createFiles(data.root, fail, layout, () => rail.about()?.context);
    connectFiles(files);
  }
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
        const context = live ? data.sessions?.find((s) => s.name === name && s.rowId) : undefined;
        const pane = await openPane(name, mode, step.place === 'tab' ? undefined : step.place, context);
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
  } else if (rail && !session) {
    // Where the person was, once it is known again. They can have gone somewhere else meanwhile.
    const last = localStorage.getItem('place:' + data.root) ?? '';
    let moved = false;
    remember = () => (moved = true);
    overview('');
    moved = false;
    await rail.read;
    remember = (key) => localStorage.setItem('place:' + data.root, key);
    if (!moved) await rail.enter(last).catch(fail);
  } else {
    const name = session || 'shell';
    if (session && !data.terminals.includes(name) && !(data.direct && name === 'shell'))
      throw Error('Session not running: ' + name);
    const known = data.sessions?.find((s) => s.name === name && s.rowId);
    const context = known && { view: known.view, rowId: known.rowId, run: known.run };
    await openPane(name, data.terminals.includes(name) ? 'attach' : 'shell', undefined, context);
  }
  if (session || saved || layoutName) remember = (key) => localStorage.setItem('place:' + data.root, key);
  starting = false;
  window.onfocus = () => refresh().catch(fail);
  if (sessionsChanged) await refresh();
  await files?.restore();
}
load().catch((e) => {
  console.error(e);
  fail(e);
});
