import { overview, spaceOf } from './panes.js';
const $ = (id) => document.getElementById(id);
const priority = ['unknown', 'idle', 'working', 'done', 'error', 'blocked'];
const words = { working: 'Working', blocked: 'Needs you', done: 'Done', error: 'Failed' };
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function labelStatus(node, value) {
  if (!value) return;
  const label = element('em', value.text, 'status');
  label.dataset.tone = value.tone;
  label.title = value.text;
  node.prepend(label);
}
export function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon ' + id);
  svg.setAttribute('viewBox', '0 0 24 24');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}
/** The mark of what runs under this name. */
export const markOf = (run) =>
  run.includes('claude') ? 'claude' : run.includes('codex') ? 'codex' : /^(run|dev|start)/.test(run) ? 'play' : 'prompt';
function badge(node, state = 'unknown', message = '') {
  node.dataset.state = state;
  node.title = message;
  node.textContent = words[state] ?? '';
  node.hidden = !words[state];
}
export const keyOf = (view, id) => JSON.stringify([view, id]);

const normalize = (text) => text.toLowerCase().replace(/ı/g, 'i').replace(/i\u0307/g, 'i');

function sectionsOf(items) {
  const byId = new Map(items.map((item) => [item.row.id, item]));
  const sections = new Map([['', []]]);
  for (const item of items) {
    item.parent = byId.get(item.row.parent);
    item.children = [];
    item.waiting = !!item.row.needs;
  }
  // Drop every edge in a cycle, keeping children that lead into it.
  for (const item of items) {
    const chain = [];
    let next = item;
    while (next && !next.root && !next.visiting) {
      next.visiting = true;
      chain.push(next);
      next = next.parent;
    }
    if (next && !next.root)
      for (const member of chain.slice(chain.indexOf(next))) member.parent = undefined;
    for (const member of chain.reverse()) {
      member.root = member.parent?.root ?? member;
      member.depth = member.parent ? member.parent.depth + 1 : 0;
    }
    const title = item.root.row.group ?? '';
    if (!sections.has(title)) sections.set(title, []);
    if (item.parent) item.parent.children.push(item);
    else sections.get(title).push(item);
    const { row } = item;
    item.search = normalize([row.title, row.id, row.detail, row.status?.text, title, row.group,
      ...(row.tags ?? []).flatMap((tag) => [tag.title, tag.text])].join('\n'));
  }
  for (const item of items) {
    if (!item.waiting) continue;
    for (let p = item.parent; p && !p.waiting; p = p.parent) p.waiting = true;
  }
  const first = (a, b) => Number(b.waiting) - Number(a.waiting);
  return Array.from(sections, ([title, roots]) => {
    const members = [];
    const stack = roots.sort(first).reverse();
    while (stack.length) {
      const item = stack.pop();
      members.push(item);
      stack.push(...item.children.sort(first).reverse());
    }
    return { title, members };
  });
}

function rowList(group, heading, list, key) {
  const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
  const folded = new Set(saved.folded);
  const choices = new Map(saved.choices);
  const save = () => localStorage.setItem(key, JSON.stringify({ folded: [...folded], choices: [...choices] }));
  const toggle = element('button', null, 'filter');
  toggle.title = 'Filter ' + heading.firstChild.data;
  toggle.setAttribute('aria-label', toggle.title);
  toggle.append(icon('filter-icon'));
  toggle.hidden = true;
  const count = element('span');
  heading.append(count);
  const line = element('div', null, 'filters');
  const query = element('input');
  query.placeholder = 'Filter…';
  query.setAttribute('aria-label', 'Search ' + heading.firstChild.data);
  const menus = element('div', null, 'facets');
  const chips = element('div', null, 'chips');
  const clear = element('button', 'Clear');
  const empty = element('p', 'Nothing matches');
  const reset = element('button', 'Clear');
  empty.append(reset);
  line.append(query, menus);
  group.append(toggle, line, chips, list);
  function expand(open) {
    line.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  expand(false);
  toggle.onclick = () => {
    expand(line.hidden);
    if (!line.hidden) query.focus();
  };
  let sections = [], total = 0, tagged = false, signature;
  function filter() {
    const needle = normalize(query.value.trim());
    let found = 0;
    for (const { title, members, button, size, waits } of sections) {
      const closed = folded.has(title);
      let matches = 0, waiting = 0;
      for (const item of members) {
        const { card, row } = item;
        let match = item.search.includes(needle);
        for (const [label, values] of choices)
          if (!row.tags?.some((tag) => tag.title === label && values.includes(tag.text))) {
            match = false;
            break;
          }
        if (card.hidden !== (closed || !match)) card.hidden = closed || !match;
        if (match) {
          matches++;
          if (row.needs) waiting++;
        }
      }
      if (button) {
        button.hidden = !matches;
        button.setAttribute('aria-expanded', String(!closed));
        size.textContent = matches;
        waits.textContent = closed && waiting ? waiting + ' waiting' : '';
      }
      found += matches;
    }
    const active = !!(choices.size || needle);
    count.textContent = active ? found + ' of ' + total : '';
    toggle.hidden = !(active || tagged || total > 8);
    if (toggle.hidden) expand(false);
    clear.hidden = !active;
    empty.hidden = !!found;
    empty.firstChild.data = active ? 'Nothing matches' : 'None yet';
    reset.hidden = !active;
  }
  query.oninput = filter;
  group.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || line.hidden || menus.querySelector(':popover-open')) return;
    event.preventDefault();
    if (query.value) {
      query.value = '';
      filter();
      query.focus();
    } else {
      expand(false);
      toggle.focus();
    }
  });
  function select(title, text, checked) {
    const values = new Set(choices.get(title));
    if (checked) values.add(text);
    else values.delete(text);
    if (values.size) choices.set(title, [...values]);
    else choices.delete(title);
    save();
    showChoices();
    filter();
  }
  const tones = new Map();
  function dot(node, title, text) {
    if (title === 'Status' && tones.has(text)) node.dataset.tone = tones.get(text);
  }
  function showChoices() {
    chips.replaceChildren();
    for (const [title, values] of choices)
      for (const text of values) {
        const label = title + ': ' + text;
        const chip = element('button');
        dot(chip, title, text);
        chip.append(element('span', label), '×');
        chip.setAttribute('aria-label', 'Remove ' + label);
        chip.onclick = () => {
          select(title, text, false);
          (toggle.hidden ? heading : line.hidden ? toggle : query).focus();
        };
        chips.append(chip);
      }
    chips.append(clear);
    for (const input of menus.querySelectorAll('input'))
      input.checked = choices.get(input.name)?.includes(input.value) ?? false;
  }
  clear.onclick = reset.onclick = () => {
    choices.clear();
    query.value = '';
    save();
    showChoices();
    filter();
    (toggle.hidden ? heading : line.hidden ? toggle : query).focus();
  };
  function facets(items) {
    tones.clear();
    for (const { row } of items)
      if (row.status) tones.set(row.status.text, row.status.tone);
    const titles = new Map();
    for (const { row } of items)
      for (const { title, text } of row.tags ?? []) {
        if (!titles.has(title)) titles.set(title, new Map());
        const values = titles.get(title);
        if (!values.has(text)) values.set(text, new Set());
        values.get(text).add(row.id);
      }
    tagged = !!titles.size;
    const next = JSON.stringify([...titles].map(([title, values]) =>
      [title, [...values].map(([text, ids]) => [text, ids.size, title === 'Status' && tones.get(text)])]));
    if (signature === next) return;
    signature = next;
    showChoices();
    const focused = document.activeElement;
    const open = menus.querySelector(':popover-open');
    const top = open?.scrollTop;
    const current = menus.contains(focused) && (focused.name || focused.textContent);
    menus.replaceChildren();
    for (const [title, values] of titles) {
      const button = element('button', title);
      button.title = title;
      const menu = element('div', null, 'values');
      menu.popover = 'auto';
      menu.setAttribute('role', 'group');
      menu.setAttribute('aria-label', title);
      button.popoverTargetElement = menu;
      button.setAttribute('aria-expanded', 'false');
      menu.onbeforetoggle = (e) => button.setAttribute('aria-expanded', String(e.newState === 'open'));
      for (const [text, ids] of values) {
        const input = element('input');
        input.type = 'checkbox';
        input.name = title;
        input.value = text;
        input.checked = choices.get(title)?.includes(text) ?? false;
        input.onchange = () => select(title, text, input.checked);
        const label = element('label');
        dot(label, title, text);
        label.append(input, element('span', text), element('span', ids.size));
        menu.append(label);
      }
      menus.append(button, menu);
      if (open?.ariaLabel === title) {
        menu.showPopover({ source: button });
        menu.scrollTop = top;
      }
      if (current === title) {
        const option = [...menu.querySelectorAll('input')].find((input) => input.value === focused.value);
        (option ?? button).focus({ preventScroll: true });
      }
    }
    if (current && document.activeElement === document.body) query.focus({ preventScroll: true });
  }
  showChoices();
  return (items) => {
    const scroll = group.closest('.scroll');
    const top = scroll.scrollTop;
    const focused = document.activeElement;
    const id = focused.closest('article')?.dataset.id;
    total = items.length;
    sections = sectionsOf(items);
    const fragment = document.createDocumentFragment();
    for (const section of sections) {
      const { title, members } = section;
      if (title) {
        const button = element('button', null, 'fold');
        section.button = button;
        section.size = element('span');
        section.waits = element('span', null, 'needs');
        button.append(element('span', title), section.size, section.waits);
        button.onclick = () => {
          if (!folded.delete(title)) folded.add(title);
          save();
          filter();
        };
        fragment.append(button);
      }
      for (const { card, depth } of members) {
        if (depth) card.style.marginLeft = Math.min(depth * 12, 48) + 'px';
        fragment.append(card);
      }
    }
    facets(items);
    filter();
    fragment.append(empty);
    const restore = list.contains(focused) || focused === reset;
    list.replaceChildren(fragment);
    if (restore) {
      const target = focused === reset ? reset : id ? items.find(({ row }) => row.id === id)?.card.firstChild
        : sections.find(({ title }) => title === focused.firstChild?.textContent)?.button;
      (target ?? heading).focus({ preventScroll: true });
    }
    scroll.scrollTop = top;
  };
}

// Multiline drafts require bracketed paste. A shell or a finished session must never receive them.
export function draftTargets(panes, view, row) {
  return [...panes].filter(p => !p.done && p.id && p.context?.view === view &&
    p.context.rowId === row.id && p.context.cwd === row.cwd &&
    ['codex', 'claude'].includes(markOf(p.context.run ?? '')) && p.term?.modes.bracketedPasteMode);
}

export function createRail({ api, openPage, openPane, shell, start, sessionPanes, focus, fail, enterSpace, changed }) {
  const sessions = new Map();
  const rows = new Map();
  const loaders = new Map();
  let version = 0,
    selected,
    terminals = new Set(),
    config,
    frame,
    fresh;
  /** The row whose terminals or page are in front. Empty for the project itself. */
  let here = '';
  /** The row or project that was in front beside the lists. */
  let beside = '';
  let actionsOf = {};
  let counts = false;
  function record(item, rev, context) {
    if (!item.name || !priority.includes(item.state)) return;
    const prior = sessions.get(item.name);
    if (prior?.rev > rev) return;
    const seen =
      (selected === item.name && document.hasFocus()) || (prior?.state === item.state && prior.seen);
    sessions.set(item.name, {
      rowId: context?.rowId,
      view: context?.view,
      ...prior,
      ...item,
      message: item.message || '',
      rev,
      seen,
    });
  }
  const contextOf = (view, row, action) => ({
    view,
    rowId: row.id,
    run: action?.run ?? 'shell',
    cwd: row.cwd,
    title: action?.title,
  });
  function visit(name, context) {
    const pane = [...sessionPanes()].find((p) => p.name === name && (!p.done || !context));
    if (pane) return focus(pane);
    return terminals.has(name) || !context ? openPane(name, 'attach', undefined, context) : start(name, context);
  }
  const begin = (view, row, action) => action.page
    ? openPage(view, row, action)
    : visit(action.session, contextOf(view, row, action))?.catch?.(fail);
  function find(key) {
    for (const [group, { name, items }] of rows)
      for (const { row, card } of items) if (keyOf(name, row.id) === key) return { group, name, row, card };
  }
  /** What a row offers. One that runs is shown instead of started again. */
  const offers = (view, row) =>
    row.actions
      .filter((action) => !action.menu)
      .map((action) => ({
        title: action.title,
        mark: action.page ? null : markOf(action.run),
        runs: terminals.has(action.session),
        go: () => begin(view, row, action),
      }));
  /** The state to tell of a row or of the project: the one that matters most. */
  const waits = (s) => s.state === 'blocked' || (!s.seen && ['done', 'error'].includes(s.state));
  const shown = (s) => (['done', 'error'].includes(s.state) && s.seen ? 'idle' : s.state);
  const strongest = (list) =>
    list.reduce((a, b) => (priority.indexOf(shown(b)) > (a ? priority.indexOf(shown(a)) : 0) ? b : a), undefined);
  const sessionNames = (row) => row.actions.filter(action => action.run).map(action => action.session);
  const inRow = (view, row) => {
    const names = new Set(sessionNames(row));
    return [...sessions.values()].filter((s) => names.has(s.name) || (s.view === view && s.rowId === row.id));
  };
  /** What runs in a row: its actions, and the shells opened beside them. */
  const running = (view, row) => {
    const names = new Set(sessionNames(row));
    const shells = [...sessions.values()].filter((s) => !names.has(s.name) && s.view === view && s.rowId === row.id);
    return [...names, ...shells.map(({ name }) => name)]
      .filter((name) => terminals.has(name))
      .map((name) => ({ name, action: row.actions.find((action) => action.session === name) }));
  };
  /** The terminals that a row stands for. */
  function ofRows() {
    const names = new Set();
    for (const { items } of rows.values())
      for (const { row } of items) for (const session of sessionNames(row)) names.add(session);
    // One whose row is gone is found in the project.
    for (const s of sessions.values()) if (s.rowId && find(keyOf(s.view, s.rowId))) names.add(s.name);
    return names;
  }
  const ofProject = () => {
    const placed = ofRows();
    return [...terminals].filter((name) => !placed.has(name));
  };
  /** Shows a row, or the project: its page, or the terminal that waits, or the one used last. */
  let entered = 0;
  async function enter(key) {
    // Another place chosen while terminals open is the one that counts.
    const mine = ++entered;
    if (key === 'appearance' || key === 'notifications') return enterSpace(key);
    const at = key ? find(key) : undefined;
    if (at?.row.page) return openPage(at.name, at.row);
    const open = new Set([...sessionPanes()].filter((p) => !p.done).map((p) => p.name));
    if (at) {
      for (const { name, action } of running(at.name, at.row))
        if (mine === entered && !open.has(name)) await openPane(name, 'attach', undefined, contextOf(at.name, at.row, action));
    } else if (!key) for (const name of ofProject()) if (mine === entered && !open.has(name)) await openPane(name, 'attach');
    if (mine !== entered) return;
    const waiting = at && inRow(at.name, at.row).find(waits);
    if (waiting && [...sessionPanes()].some((p) => p.name === waiting.name)) return visit(waiting.name);
    enterSpace(at ? key : '');
  }
  let told;
  /** What is in front, for a project that keeps account of it. */
  function tellPlace() {
    if (!counts || !api.at) return;
    if (here === 'appearance' || here === 'notifications') {
      if (told !== here) api.at(null);
      told = here;
      return;
    }
    const at = here && find(here);
    if (here && !at) return;
    const place = at ? { view: at.name, id: at.row.id, title: at.row.title } : { view: '', id: '', title: '' };
    const next = JSON.stringify(place);
    if (next === told) return;
    told = next;
    api.at(place);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function draw() {
    frame = 0;
    tellPlace();
    const tabs = new Map();
    for (const p of sessionPanes()) {
      const s = sessions.get(p.name);
      const list = tabs.get(p.tab.button) ?? [];
      if (s) list.push(s);
      tabs.set(p.tab.button, list);
    }
    for (const [button, list] of tabs) {
      const s = strongest(list);
      if (s && words[shown(s)]) button.dataset.state = shown(s);
      else delete button.dataset.state;
      button.title = [button.textContent, s && words[shown(s)], s?.message].filter(Boolean).join(' · ');
    }
    const notices = [];
    const placed = new Set();
    for (const group of loaders.keys()) {
      if (!rows.has(group)) continue;
      const { name, items, title } = rows.get(group);
      let count = 0;
      for (const { row, card, tag, marks, bell } of items) {
        const current = keyOf(name, row.id) === here;
        if (current) card.setAttribute('aria-current', 'true');
        else card.removeAttribute('aria-current');
        const related = inRow(name, row);
        const s = strongest(related);
        const state = s && words[shown(s)] ? shown(s) : row.state;
        badge(tag, state, s?.message);
        const start = notices.length;
        const key = keyOf(name, row.id);
        if (row.needs || row.state === 'blocked') notices.push({ key, name, title, row });
        for (const session of related) {
          if (session.state !== 'blocked' || placed.has(session.name)) continue;
          placed.add(session.name);
          notices.push({ key, name, title, row, session });
        }
        const pending = notices.length - start;
        count += pending;
        bell.hidden = !pending;
        if (pending) {
          bell.lastElementChild.textContent = pending;
          bell.title = pending + ' waiting for ' + row.id;
          bell.setAttribute('aria-label', bell.title);
        }
        const live = running(name, row).map(({ action }) => markOf(action?.run ?? 'shell'));
        card.toggleAttribute('data-open', live.length > 0);
        const now = live.join();
        if (marks.dataset.now !== now) {
          marks.dataset.now = now;
          marks.replaceChildren(...new Set(live).values().map(icon));
        }
      }
      if (group.hasAttribute('data-icon')) {
        const open = group.querySelector('.place');
        if (count) open.dataset.state = 'blocked';
        else delete open.dataset.state;
        if ((here === 'appearance' && group.dataset.icon === 'settings') ||
            items.some(({ row }) => keyOf(name, row.id) === here)) open.setAttribute('aria-current', 'true');
        else open.removeAttribute('aria-current');
        continue;
      }
      const waiting = group.querySelector('summary b');
      waiting.textContent = count || '';
      waiting.title = count + ' waiting';
    }
    for (const session of sessions.values())
      if (session.state === 'blocked' && !placed.has(session.name))
        notices.push({ title: 'Terminals', session, key: '' });
    drawInbox(notices);
    const own = ofProject();
    const home = $('home');
    const lists = $('lists');
    const page = wide(here);
    $('settings-button').ariaCurrent = here === 'appearance' ? 'true' : null;
    for (const [button, current] of [[home, !here], [lists, here && !page]])
      if (current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    const tell = (button, list) => {
      const state = shown(strongest(list) ?? { state: 'idle' });
      if (words[state]) button.dataset.state = state;
      else delete button.dataset.state;
    };
    tell(home, own.flatMap((name) => sessions.get(name) ?? []));
    // Told on the list itself while that is on screen.
    const rowSessions = [...sessions.values()].filter((s) => s.rowId);
    tell(lists, page || document.body.classList.contains('folded') ? rowSessions : []);
    changed();
  }
  /** What can be copied, told as it is copied. */
  const copies = (row) =>
    row.copy?.length
      ? row.copy.map(({ title, text }) => ({ under: 'Copy', label: title + ':  ' + text.slice(0, 70), go: () => api.copy(text) }))
      : row.page ? [] : [{ label: 'Copy ' + row.id, go: () => api.copy(row.id) }];
  const choose = async (entries, point) =>
    entries[await api.menu(entries.map(({ label, under }) => (under ? [under, label] : label ?? null)), point)]?.go();
  const drafts = (view, row, item) => [
    { label: 'Copy ' + item.title, go: () => api.copy(item.text) },
    ...draftTargets(sessionPanes(), view, row).map(pane => ({
      label: 'Paste ' + item.title + ' into ' + (pane.context.title ?? pane.name),
      go: () => {
        if (!draftTargets(sessionPanes(), view, row).includes(pane)) return fail(Error('Session unavailable'));
        // eslint-disable-next-line no-control-regex
        const text = item.text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
        api.copy(text);
        focus(pane);
        pane.term.paste(text);
      },
    })),
  ];
  const shared = row => row.copy?.filter(item => row.facts?.some(fact => fact.title === item.title)) ?? [];
  /** A page of the project itself, which has no use for the lists beside it. */
  const wide = (key) => key === 'appearance' || key === 'notifications' || [...rows].some(([group, { name, items }]) =>
    group.hasAttribute('data-icon') && items.some(({ row }) => keyOf(name, row.id) === key));
  async function menuOf(view, row, point) {
    const entries = [
      ...offers(view, row).map(({ title, runs, go }) => ({ label: runs ? 'Go to ' + title : title, go })),
      ...(row.cwd ? [{ label: 'New shell', go: () => shell(undefined, contextOf(view, row)).catch(fail) }] : []),
      {},
      ...(row.links ?? []).map(({ title, url }) => ({ label: title, go: () => api.link(url) })),
      ...(row.cwd ? [{ label: 'Open folder', go: () => api.folder(row.cwd).catch(fail) }] : []),
      ...copies(row),
      {},
      ...row.actions
        .filter((action) => action.menu)
        .map((action) => ({ label: action.title, go: () => begin(view, row, action) })),
    ];
    return choose(entries, point);
  }
  function addView(name, view, actions, needed, root) {
    const group = element('details');
    const heading = element('summary', view.title);
    heading.append(element('b'));
    const list = element('div', null, 'rows');
    const reload = element('button');
    reload.append(icon('refresh-icon'));
    reload.title = 'Refresh ' + view.title;
    reload.setAttribute('aria-label', reload.title);
    const error = element('p', 'Could not be read. Check the project command.');
    error.hidden = true;
    group.append(heading);
    if (view.icon) {
      group.dataset.icon = view.icon;
      group.toggleAttribute('data-last', view.icon === 'settings');
      const open = element('button', null, 'place');
      open.append(icon(view.icon), element('span', view.title));
      open.onclick = async () => {
        // Reading it is also what starts the server of its page again.
        await load();
        const row = rows.get(group)?.items[0]?.row;
        if (row) return enter(keyOf(name, row.id)).catch(fail);
        if (view.icon === 'settings') await enter('appearance');
        fail(Error(view.title + ' could not be read. Check the project command.'));
      };
      if (view.icon === 'settings') {
        $('project-tab').onclick = () => {
          const row = rows.get(group)?.items[0]?.row;
          if (row) enter(keyOf(name, row.id)).catch(fail);
          else open.click();
        };
      }
      group.append(open, list);
      list.hidden = true;
    } else group.append(reload);
    const render = !view.icon && rowList(group, heading, list, JSON.stringify(['view', root, name]));
    if (view.add) {
      const add = element('button', null, 'add');
      add.append(icon('plus'));
      add.title = actions[view.add].description;
      add.setAttribute('aria-label', add.title);
      add.onclick = () =>
        (terminals.has(view.add) ? openPane(view.add, 'attach') : start(view.add)).catch(fail);
      if (view.icon) group.append(add);
      else group.querySelector('.filters').before(add);
    }
    group.append(error);
    loaders.set(group, load);
    $(view.icon ? 'places' : 'views').append(group);
    const interval = (view.refreshSeconds || 0) * 1000;
    // One that is kept fresh is there to be looked at.
    group.open = interval > 0 || !!view.icon;
    let timer, due, pending = false;
    function resume() {
      if (interval) clearTimeout(timer);
      if (document.hidden || reload.disabled) return;
      if (!interval) {
        if (needed) load();
        return;
      }
      const remaining = due - Date.now();
      if (remaining > 0) timer = setTimeout(resume, Math.min(remaining, 2147483647));
      else load();
    }
    async function load() {
      if (!group.isConnected || !(group.open || interval || needed)) return;
      clearTimeout(timer);
      if (reload.disabled) {
        pending = true;
        return;
      }
      pending = false;
      const refocus = document.activeElement === reload;
      reload.disabled = true;
      if (!rows.has(group)) list.replaceChildren(element('p', 'Loading…'));
      try {
        const result = await api.view(name);
        if (!group.isConnected) return;
        const items = [];
        for (const row of result.rows) {
          const card = element('article');
          card.dataset.id = row.id;
          const show = element('button', null, 'title');
          show.title = [row.title, row.needs, row.detail].filter(Boolean).join('\n');
          const tag = element('small');
          const marks = element('i');
          const about = row.needs ?? row.detail;
          const detail = element('span', about, row.needs ? 'needs' : '');
          if (row.needs && shared(row).length) {
            detail.title = 'Copy or paste into a session';
            detail.onclick = event => {
              event.stopPropagation();
              choose(shared(row).flatMap(item => drafts(name, row, item))).catch(fail);
            };
          }
          labelStatus(detail, row.status);
          show.append(element('strong', row.title), tag, detail, marks);
          show.onclick = () => enter(keyOf(name, row.id)).catch(fail);
          card.oncontextmenu = (event) => {
            event.preventDefault();
            // The key of the menu tells no place of the pointer.
            const { left, bottom } = show.getBoundingClientRect();
            const keyboard = event.button !== 2;
            menuOf(name, row, keyboard ? { x: left + 16, y: bottom } : undefined).catch(fail);
          };
          card.append(show);
          const bell = element('button', null, 'row-bell');
          bell.hidden = true;
          bell.append(icon('bell'), element('span'));
          bell.onclick = () => notifications(keyOf(name, row.id));
          card.append(bell);
          items.push({ row, tag, card, marks, bell });
        }
        needed = items.some(({ row }) => row.needs);
        error.hidden = true;
        const before = rows.get(group);
        if (render) render(items);
        items.sort((a, b) => Number(!!b.row.needs) - Number(!!a.row.needs));
        rows.set(group, { name, items, title: view.title });
        // One just made is what comes next.
        if (fresh?.name === name && fresh.until > Date.now() && before) {
          const known = new Set(before.items.map(({ row }) => row.id));
          const made = items.find(({ row }) => !known.has(row.id));
          if (made) {
            fresh = undefined;
            enter(keyOf(name, made.row.id)).catch(fail);
          }
        }
        schedule();
      } catch {
        if (!rows.has(group)) list.replaceChildren();
        error.hidden = !!view.icon;
      } finally {
        reload.disabled = false;
        if (!group.isConnected) return;
        if (refocus && document.activeElement === document.body) reload.focus({ preventScroll: true });
        if (pending) void load();
        else if (interval) {
          due = Date.now() + interval;
          resume();
        } else if (group.open && view.refresh)
          timer = setTimeout(load, Math.min(view.refresh * 1000, 2147483647));
      }
    }
    group.ontoggle = () => {
      if (interval) return;
      if (group.open && !reload.disabled) load();
      else clearTimeout(timer);
    };
    reload.onclick = load;
    document.addEventListener('visibilitychange', resume);
    if (interval) window.addEventListener('focus', resume);
    group.addEventListener('dispose', () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    });
    if (interval || needed) return load();
  }
  let scope, rendered;
  const alerts = $('notifications');
  alerts.hidden = false;
  alerts.onclick = () => notifications();
  function notifications(key) {
    scope = key;
    enter('notifications').catch(fail);
  }
  function drawInbox(notices) {
    alerts.lastElementChild.hidden = !notices.length;
    alerts.lastElementChild.textContent = notices.length;
    alerts.title = 'Notifications (' + notices.length + ')';
    alerts.ariaCurrent = here === 'notifications' ? 'true' : null;
    if (here !== 'notifications') return;
    const inbox = $('inbox');
    const visible = scope ? notices.filter(n => n.key === scope) : notices;
    const signature = JSON.stringify([scope, visible.map(({ key, title, row, session }) =>
      [key, title, row, session?.name, session?.message])]);
    if (signature === rendered) return;
    rendered = signature;
    const body = element('div');
    const heading = element('div', null, 'inbox-heading');
    heading.append(element('h1', 'Notifications'));
    if (scope) {
      const all = element('button', 'Show all', 'link');
      all.onclick = () => notifications();
      heading.append(all);
    }
    body.append(heading, element('p', (scope ? JSON.parse(scope)[1] + ' / ' : '') + visible.length + ' waiting'));
    if (!visible.length) {
      const empty = element('div', null, 'inbox-empty');
      empty.append(icon('bell'), element('strong', 'Nothing needs your attention'));
      body.append(empty);
    }
    for (const { title, key, row, name, session } of visible) {
      const item = element('article');
      const info = element('div');
      const label = row && !row.page ? [title, row.id].join(' / ') : title;
      const action = row?.actions.find(a => a.session === session?.name && a.run);
      const reason = session ? session.message || 'Needs you' : row.needs || row.detail || 'Needs you';
      const subject = session ? action?.title || session.name : row.title;
      info.append(element('span', label), element('strong', subject === label ? reason : subject));
      if (subject !== label) info.append(element('p', reason));
      const buttons = element('div');
      const open = element('button', session ? 'Go to session' : 'Open');
      open.onclick = () => {
        if (!session) {
          if (row.page) return enter(key).catch(fail);
          // A waiting action belongs to the overview even if this row has a live terminal.
          ++entered;
          return overview(key);
        }
        const pane = [...sessionPanes()].find(p => p.name === session.name && !p.done);
        if (pane) return focus(pane);
        if (terminals.has(session.name))
          return openPane(session.name, 'attach', undefined, row ? contextOf(name, row, action) : undefined).catch(fail);
        enter(key).catch(fail);
      };
      if (!session && shared(row).length) {
        const copy = element('button', 'Copy / Paste...', 'link');
        copy.onclick = () => choose(shared(row).flatMap(one => drafts(name, row, one))).catch(fail);
        buttons.append(copy);
      }
      buttons.append(open);
      item.append(info, buttons);
      body.append(item);
    }
    inbox.replaceChildren(body);
  }
  $('home').onclick = () => enter('').catch(fail);
  $('lists').onclick = () => {
    if (here && !wide(here)) return;
    const all = [...rows].filter(([group]) => !group.hasAttribute('data-icon'));
    const [name, row] = all.flatMap(([, { name, items }]) => items.map(({ row }) => [name, row]))[0] ?? [];
    enter(find(beside) ? beside : row ? keyOf(name, row.id) : '').catch(fail);
  };
  window.addEventListener('focus', () => {
    const current = sessions.get(selected);
    if (current) {
      current.seen = true;
      schedule();
    }
  });
  /** The view an action adds a row to. */
  const adds = (run) =>
    actionsOf[run]?.adds ?? Object.entries(JSON.parse(config || '[{}]')[0]).find(([, { add }]) => add === run)?.[0];
  let first;
  return {
    enter,
    adds,
    /** When every view that is kept fresh has been read once. */
    get read() {
      return first;
    },
    reload() {
      for (const load of loaders.values()) load();
    },
    /** What a view adds rows with has ended well: go to what it made. */
    added(run) {
      const view = adds(run);
      if (view) fresh = { name: view, until: Date.now() + 15000 };
      return !!view;
    },
    /** What the commands can find: every row, and what can be done with it. */
    items() {
      const all = [...rows].flatMap(([group, { name, items }]) =>
        items.flatMap(({ row, card }) => [
          {
            place: true,
            label: [row.title, row.id !== row.title && !row.page && row.id].filter(Boolean).join(' · '),
            last: group.hasAttribute('data-icon'),
            kind: group.hasAttribute('data-icon') ? 'Open' : group.firstElementChild.firstChild.data,
            go() {
              group.open = true;
              enter(keyOf(name, row.id)).catch(fail);
              card.scrollIntoView({ block: 'nearest' });
            },
          },
          ...row.actions.map((action) => ({
            label: action.title + ' · ' + row.title,
            title: row.id,
            here: keyOf(name, row.id) === here,
            kind: action.page ? 'Open' : terminals.has(action.session) ? 'Go to' : 'Start',
            go: () => begin(name, row, action),
          })),
        ]),
      );
      all.push({ place: true, last: true, label: 'Terminals', kind: 'Open', go: () => enter('').catch(fail) });
      return all.sort((a, b) => !!a.last - !!b.last);
    },
    share: (view, row, item, point) => choose(drafts(view, row, item), point),
    placed: ofRows,
    wide,
    copy: (row, point) => choose(copies(row).map(({ label, go }) => ({ label, go })), point),
    stateOf: (name) => sessions.get(name)?.state ?? 'unknown',
    /** What is known of the row in front. Nothing for the project itself. */
    about() {
      const at = find(here);
      return at && { row: at.row, offers: offers(at.name, at.row), context: contextOf(at.name, at.row) };
    },
    /** Told what is in front: a pane, or the overview of a row or of the project. */
    at(key, pane) {
      here = key;
      if (key && !wide(key)) beside = key;
      tellPlace();
      selected = pane?.page ? undefined : pane?.name;
      const current = sessions.get(selected);
      if (current) current.seen = true;
      schedule();
    },
    get version() {
      return version;
    },
    event(item) {
      record(item, ++version, [...sessionPanes()].find((p) => p.name === item.name)?.context);
      schedule();
    },
    focus(pane) {
      this.at(spaceOf(pane), pane);
    },
    update(data, rev) {
      terminals = new Set(data.terminals);
      actionsOf = data.actions;
      counts = !!data.app?.activity;
      const known = new Set([...terminals, ...(data.sessions || []).map((s) => s.name)]);
      for (const [name, s] of sessions) if (!known.has(name) && s.rev <= rev) sessions.delete(name);
      for (const item of data.sessions || []) record(item, rev);
      const next = JSON.stringify([data.views || {}, data.viewOrder]);
      if (next !== config) {
        config = next;
        const needed = new Set();
        for (const { name, items } of rows.values())
          if (items.some(({ row }) => row.needs)) needed.add(name);
        for (const group of loaders.keys()) {
          group.dispatchEvent(new Event('dispose'));
          group.remove();
        }
        rows.clear();
        loaders.clear();
        // As the project wrote them.
        const views = (data.viewOrder ?? []).map((name) => [name, data.views[name]]);
        const list = views.find(([, { icon }]) => !icon)?.[1];
        $('settings-button').hidden = !api.appearance || views.some(([, view]) => view.icon === 'settings');
        $('lists').hidden = !list;
        $('lists').lastElementChild.textContent = $('lists').title = list?.title ?? '';
        first = Promise.all(
          views.map(([name, view]) => addView(name, view, data.actions, needed.has(name), data.root)),
        );
      }
      schedule();
    },
  };
}
