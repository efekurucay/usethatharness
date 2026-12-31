import { overview, spaceOf } from './panes.js';
import { clean } from './term.js';
const $ = (id) => document.getElementById(id);
const priority = ['unknown', 'idle', 'working', 'done', 'error', 'blocked'];
const words = { working: 'Working', blocked: 'Needs you', done: 'Finished', error: 'Failed' };
export const agents = { claude: 'Claude', codex: 'Codex' };
export function element(tag, text, className) {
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
export function badge(node, state = 'unknown', message = '', text = words[state]) {
  node.dataset.state = state;
  node.title = message;
  node.textContent = text ?? '';
  node.hidden = !words[state];
}
/** Tells by its form too how a part stands, for who cannot tell the colours apart. */
export function mark(tone) {
  const node = element('i', null, 'mark');
  node.dataset.tone = tone;
  if (tone === 'done') node.append(icon('check'));
  return node;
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
    item.search = normalize([row.title, row.id, row.detail, row.status?.text, title, row.group, row.needs,
      ...(row.parts?.items ?? []).flatMap((part) => [part.title, part.text]),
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
  // The heading makes way for a tab when there are several lists.
  const anchor = () => (heading.checkVisibility() ? heading : group.tab ?? heading);
  const line = element('div', null, 'filters');
  const query = element('input');
  query.placeholder = 'Filter…';
  query.setAttribute('aria-label', 'Search ' + heading.firstChild.data);
  const menus = element('div', null, 'facets');
  const chips = element('div', null, 'chips');
  const clear = element('button', 'Clear');
  clear.hidden = true;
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
    if (group.tab) group.tab.firstElementChild.textContent = count.textContent || total || '';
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
          (toggle.hidden ? anchor() : line.hidden ? toggle : query).focus();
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
    (toggle.hidden ? anchor() : line.hidden ? toggle : query).focus();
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
      (target ?? anchor()).focus({ preventScroll: true });
    }
    scroll.scrollTop = top;
  };
}

/** An agent takes a draft of many lines when it has asked for pastes to be told apart. A shell never gets one. */
export const takesDrafts = (pane) => !pane.done && !!pane.id && !!pane.term?.modes.bracketedPasteMode;
/** A second terminal of an action has a number after the name of the first. */
const base = (name) => name.replace(/^(row-[0-9a-f]{24})-\d+$/, '$1');

export function createRail({ api, openPage, openPane, shell, start, sessionPanes, focus, fail, say, enterSpace, changed }) {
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
  let tmux = false;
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
  const contextOf = (view, row, action, run = 'shell') => ({
    view,
    rowId: row.id,
    run: action?.run ?? run,
    cwd: row.cwd,
    title: action?.title,
  });
  function visit(name, context) {
    const pane = [...sessionPanes()].find((p) => p.name === name && (!p.done || !context));
    if (pane) return focus(pane);
    return terminals.has(name) || !context ? openPane(name, 'attach', undefined, context) : start(name, context);
  }
  const opening = new Set();
  /** The name for one more terminal of an action. */
  function another(first) {
    const taken = new Set([...terminals, ...opening, ...Object.keys(actionsOf), ...[...sessionPanes()].filter((p) => !p.done).map((p) => p.name)]);
    if (!terminals.has(first) && !opening.has(first)) return first;
    let i = 2;
    while (taken.has(first + '-' + i)) i++;
    return first + '-' + i;
  }
  /** Starts one more, whatever runs already. */
  async function open(first, context) {
    const name = another(first);
    opening.add(name);
    try {
      return await start(name, context);
    } finally {
      opening.delete(name);
    }
  }
  const begin = (view, row, action) => {
    if (action.page) return openPage(view, row, action);
    const context = contextOf(view, row, action);
    return (actionsOf[action.run]?.many ? open(action.session, context) : visit(action.session, context))?.catch?.(fail);
  };
  function find(key) {
    for (const [group, { name, items }] of rows)
      for (const { row, card } of items) if (keyOf(name, row.id) === key) return { group, name, row, card };
  }
  /** What a row offers. One that runs is shown instead of started again, unless many can. */
  function offers(view, row) {
    const busy = new Set(running(view, row).map(({ mark }) => mark));
    return row.actions
      .filter((action) => !action.menu)
      .map((action) => {
        const mark = action.page ? null : markOf(action.run);
        const many = !!actionsOf[action.run]?.many;
        return { title: many && agents[mark] && busy.has(mark) ? 'New ' + action.title : action.title, mark, many, agent: agents[mark], text: action.text, at: action.at, runs: !many && terminals.has(action.session), go: () => begin(view, row, action) };
      })
      // To go on with the last conversation is not for one that is open.
      .filter(({ mark, many, runs }) => many || runs || !agents[mark] || !busy.has(mark));
  }
  /** The state to tell of a row or of the project: the one that matters most. */
  const waits = (s) => s.state === 'blocked' || (!s.seen && ['done', 'error'].includes(s.state));
  const shown = (s) => (['done', 'error'].includes(s.state) && s.seen ? 'idle' : s.state);
  const strongest = (list) =>
    list.reduce((a, b) => (priority.indexOf(shown(b)) > (a ? priority.indexOf(shown(a)) : 0) ? b : a), undefined);
  const sessionNames = (row) => row.actions.filter(action => action.run).map(action => action.session);
  const inRow = (view, row) => {
    const names = new Set(sessionNames(row));
    return [...sessions.values()].filter((s) => names.has(base(s.name)) || (s.view === view && s.rowId === row.id));
  };
  let root, names = {};
  /** Several lists stand behind a tab each, so that one is read at a time. */
  const tabs = $('list-tabs');
  const lists = () => [...rows.keys(), ...loaders.keys()].filter((group, i, all) => all.indexOf(group) === i && !group.hasAttribute('data-icon'));
  function showList(name) {
    const all = lists();
    const chosen = all.find((group) => group.dataset.view === name) ?? all[0];
    tabs.hidden = all.length < 2;
    $('views').classList.toggle('tabbed', !tabs.hidden);
    for (const group of all) {
      group.hidden = !tabs.hidden && group !== chosen;
      if (!tabs.hidden) group.open = group === chosen;
      group.tab?.setAttribute('aria-selected', String(group === chosen));
    }
  }
  const titles = new Map();
  /** What a terminal is called: as the person named it, or by what runs, counted among those beside it. */
  function title(name, context) {
    if (names[name]) return names[name];
    const place = context?.view ? keyOf(context.view, context.rowId) : '';
    const known = titles.get(name);
    if (known?.place === place) return known.text;
    const run = context?.run ?? (actionsOf[name] ? name : name.replace(/-\d+$/, ''));
    const first = /^shell(-\d+)?$/.test(run) ? 'Shell' : agents[markOf(run)] ?? context?.title ?? actionsOf[run]?.description ?? name;
    // The name of one that is gone is free again.
    const open = new Set([...terminals, ...[...sessionPanes()].map((p) => p.name)]);
    for (const one of titles.keys()) if (!open.has(one)) titles.delete(one);
    const taken = new Set([...titles.values()].filter((one) => one.place === place).map(({ text }) => text));
    let text = first;
    for (let i = 2; taken.has(text); i++) text = first + ' ' + i;
    titles.set(name, { place, text });
    return text;
  }
  function rename(name, text) {
    if (text) names[name] = text;
    else delete names[name];
    localStorage.setItem('names:' + root, JSON.stringify(names));
    schedule();
  }
  const live = (name, context) => {
    const s = sessions.get(name);
    const state = s && shown(s);
    const mark = markOf(context?.run ?? name);
    return { name, context, mark, agent: agents[mark], title: title(name, context), state, message: s?.message,
      pane: () => [...sessionPanes()].find((p) => p.name === name && !p.done),
      go: () => visit(name, context)?.catch?.(fail) };
  };
  /** What runs in a row: its actions, and the shells opened beside them. */
  function running(view, row) {
    const own = new Set(sessionNames(row));
    return [...terminals]
      .filter((name) => {
        const s = sessions.get(name);
        return own.has(base(name)) || (s?.view === view && s.rowId === row.id);
      })
      .map((name) => {
        const action = row.actions.find((one) => one.session === base(name));
        return live(name, contextOf(view, row, action, sessions.get(name)?.run));
      });
  }
  /** The terminals that a row stands for. */
  function ofRows() {
    const own = new Set();
    for (const { items } of rows.values())
      for (const { row } of items) for (const session of sessionNames(row)) own.add(session);
    const placed = new Set([...own, ...[...terminals].filter((name) => own.has(base(name)))]);
    // One whose row is gone is found in the project.
    for (const s of sessions.values()) if (s.rowId && find(keyOf(s.view, s.rowId))) placed.add(s.name);
    return placed;
  }
  const ofProject = () => {
    const placed = ofRows();
    // One of a row that has not been read yet is not of the project.
    const waits = (s) => s?.rowId && ![...rows.values()].some(({ name }) => name === s.view);
    return [...terminals].filter((name) => !placed.has(name) && !waits(sessions.get(name)));
  };
  /** Shows a row, or the project: its page, or the terminal that waits, or the one used last. */
  let entered = 0;
  async function enter(key) {
    // Another place chosen while terminals open is the one that counts.
    const mine = ++entered;
    if (key === 'appearance') return enterSpace(key);
    const at = key ? find(key) : undefined;
    if (at?.row.page) return openPage(at.name, at.row);
    const open = new Set([...sessionPanes()].filter((p) => !p.done).map((p) => p.name));
    if (at) {
      for (const { name, context } of running(at.name, at.row))
        if (mine === entered && !open.has(name)) await openPane(name, 'attach', undefined, context);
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
    if (here === 'appearance') {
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
      const front = [...sessionPanes()].find((p) => p.tab.button === button && p.tab.last === p);
      if (front) front.tab.label.textContent = front.title = title(front.name, front.context);
      button.title = [button.textContent, s && words[shown(s)], s?.message].filter(Boolean).join(' · ');
    }
    const notices = [];
    const placed = new Set();
    for (const group of loaders.keys()) {
      if (!rows.has(group)) continue;
      const { name, items, title } = rows.get(group);
      let count = 0;
      for (const { row, card, tag, marks } of items) {
        const current = keyOf(name, row.id) === here;
        if (current) card.setAttribute('aria-current', 'true');
        else card.removeAttribute('aria-current');
        const related = inRow(name, row);
        const s = strongest(related);
        if (s && words[shown(s)]) badge(tag, shown(s), s.message);
        else badge(tag, row.state, '', row.state === 'error' ? 'Problem' : undefined);
        const start = notices.length;
        const key = keyOf(name, row.id);
        if (row.needs || row.state === 'blocked') notices.push({ key, name, title, row });
        for (const session of related) {
          if (session.state !== 'blocked' || placed.has(session.name)) continue;
          placed.add(session.name);
          notices.push({ key, name, title, row, session });
        }
        count += notices.length - start;
        const live = running(name, row).map(({ mark }) => mark);
        card.toggleAttribute('data-open', live.length > 0);
        const now = live.join();
        if (marks.dataset.now !== now) {
          marks.dataset.now = now;
          marks.replaceChildren(...new Set(live).values().map((mark) => {
            const node = icon(mark);
            const count = live.filter((one) => one === mark).length;
            if (count < 2) return node;
            const both = element('b', count);
            both.prepend(node);
            return both;
          }));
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
      group.tab.toggleAttribute('data-waits', count > 0);
      group.tab.title = [group.tab.firstChild.data, count && count + ' waiting', 'click again to refresh'].filter(Boolean).join(', ');
      group.tab.ariaDescription = count ? count + ' waiting' : '';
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
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Puts a text before an agent, not sent: the person can add to it first. */
  async function deliver(pane, text, fresh) {
    api.copy(text);
    // tmux takes pastes for a program that may not, and each line would then be sent.
    if (tmux) {
      focus(pane);
      return say('The text is copied. Paste it when the agent is ready.');
    }
    // What is typed now would be an answer to what it asks.
    if (sessions.get(pane.name)?.state === 'blocked') {
      focus(pane);
      return say('The text is copied. Answer the agent first, then paste it.');
    }
    // One just started takes a while, and says so by drawing.
    const until = Date.now() + 60000;
    while (!pane.done && Date.now() < until && !(takesDrafts(pane) && (!fresh || Date.now() - pane.heard > 1200))) await pause(150);
    if (!takesDrafts(pane)) throw Error('The text is copied. Paste it when the agent is ready.');
    focus(pane);
    pane.term.paste(text);
    say('Added to ' + title(pane.name, pane.context) + '. Press Enter there to send it.');
  }
  const draft = ({ intro }, items) => clean([intro, ...items.map(({ send, text }) =>
    [send, text.split(/\r\n?|\n/).map((line) => '> ' + line).join('\n')].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n'));
  /** The agents a text can go to: those that run, then one more of each. */
  function receivers(view, row) {
    return [
      ...running(view, row).filter(({ mark }) => agents[mark]).map(({ name, title, context }) => ({
        title,
        async give(text) {
          const pane = [...sessionPanes()].find((p) => p.name === name && !p.done) ?? await openPane(name, 'attach', undefined, context);
          await deliver(pane, text);
        },
      })),
      ...row.actions.filter((action) => agents[markOf(action.run ?? '')] && actionsOf[action.run]?.many && !action.menu).map((action) => ({
        title: 'New ' + agents[markOf(action.run)],
        fresh: true,
        async give(text) {
          const pane = await open(action.session, contextOf(view, row, action));
          if (pane) await deliver(pane, text, true);
        },
      })),
    ];
  }
  /** The buttons that hand notes to an agent: to the one that runs, or to one of several. */
  function sender(view, row, chosen) {
    const node = element('div', null, 'send');
    const list = receivers(view, row);
    const [only, second] = list.filter(({ fresh }) => !fresh);
    const items = chosen();
    const give = (one) => one?.give(draft(row.notes, chosen())).catch(fail);
    const pick = async () => {
      const { left, bottom } = node.getBoundingClientRect();
      const entries = list.flatMap((one, i) => (one.fresh && i && !list[i - 1].fresh ? [null, one] : [one]));
      give(entries[await api.menu(entries.map((one) => one?.title ?? null), { x: left, y: bottom + 4 })]);
    };
    const go = element('button', null, 'primary');
    go.append(icon('send'), 'Send ' + (items.length > 1 ? items.length + ' ' : '') + 'to ' + (only && !second ? only.title : 'agent…'));
    go.title = 'Adds the text to the prompt. You send it.';
    go.onclick = () => (only && !second ? give(only) : pick().catch(fail));
    node.append(go);
    if (only && !second) {
      const other = element('button', null, 'primary');
      other.append(icon('chevron'));
      other.title = 'Choose another agent';
      other.setAttribute('aria-label', other.title);
      other.onclick = () => pick().catch(fail);
      node.append(other);
    }
    for (const button of node.children) button.disabled = !items.length || !list.length;
    return node;
  }
  /** A page of the project itself, which has no use for the lists beside it. */
  const wide = (key) => key === 'appearance' || [...rows].some(([group, { name, items }]) =>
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
    group.dataset.view = name;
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
    } else {
      group.append(reload);
      const tab = group.tab = element('button', view.title);
      tab.setAttribute('role', 'tab');
      tab.append(element('span'));
      tab.onclick = () => {
        if (tab.ariaSelected === 'true') return load();
        localStorage.setItem('list:' + root, name);
        showList(name);
      };
      tabs.append(tab);
    }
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
          const detail = element('span', row.detail);
          if (row.status?.text !== row.group) labelStatus(detail, row.status);
          const now = element('div', null, 'now');
          now.append(marks, tag);
          show.append(element('strong', row.title), detail, now);
          const moved = row.parts?.items.filter(({ step, tone, note }) => step || tone !== 'quiet' || note) ?? [];
          if (moved.length) {
            const parts = element('span', null, 'parts');
            for (const part of moved) {
              const one = element('span', part.title);
              one.title = [part.title + ': ' + part.text, part.note].filter(Boolean).join(', ');
              one.prepend(mark(part.tone));
              if (part.note) one.append(element('b', '•'));
              parts.append(one);
            }
            show.append(parts);
          }
          if (row.needs) show.append(element('span', row.needs, 'needs'));
          show.onclick = () => enter(keyOf(name, row.id)).catch(fail);
          card.oncontextmenu = (event) => {
            event.preventDefault();
            // The key of the menu tells no place of the pointer.
            const { left, bottom } = show.getBoundingClientRect();
            const keyboard = event.button !== 2;
            menuOf(name, row, keyboard ? { x: left + 16, y: bottom } : undefined).catch(fail);
          };
          card.append(show);
          items.push({ row, tag, card, marks });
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
    if (!view.icon) showList(localStorage.getItem('list:' + root));
    if (interval || needed || (group.open && !group.hidden && !view.icon)) return load();
  }
  let rendered;
  const alerts = $('notifications');
  const inbox = $('inbox');
  alerts.hidden = false;
  alerts.onclick = () => {
    inbox.hidden = !inbox.hidden;
    alerts.ariaExpanded = String(!inbox.hidden);
    rendered = undefined;
    schedule();
    window.dispatchEvent(new Event('resize'));
  };
  function drawInbox(notices) {
    alerts.lastElementChild.hidden = !notices.length;
    alerts.lastElementChild.textContent = notices.length;
    alerts.title = notices.length ? 'Notifications (' + notices.length + ')' : 'Notifications';
    if (inbox.hidden) return;
    const signature = JSON.stringify(notices.map(({ key, title, name, row, session }) =>
      [key, title, row, session?.name, session?.message, row && running(name, row).map((one) => one.title)]));
    if (signature === rendered) return;
    rendered = signature;
    const heading = element('header', 'Needs you');
    const close = element('button');
    close.append(icon('cross'));
    close.title = 'Close notifications';
    close.setAttribute('aria-label', close.title);
    close.onclick = alerts.onclick;
    heading.append(close);
    const body = element('div');
    if (!notices.length) {
      const empty = element('div', null, 'inbox-empty');
      empty.append(icon('check'), element('strong', 'Nothing waits for you'));
      body.append(empty);
    }
    for (const { title: list, key, row, name, session } of notices) {
      const item = element('article');
      const subject = row?.title ?? title(session.name);
      const about = element('span', row && !row.page ? row.id : list);
      const reason = session ? (row ? title(session.name, contextOf(name, row, undefined, session.run)) + ': ' : '') + (session.message || 'Needs you') : row.needs || 'Needs you';
      item.append(about, element('strong', subject), element('p', reason));
      const buttons = element('div');
      if (!session && row.notes?.items.length) buttons.append(sender(name, row, () => row.notes.items));
      const open = element('button', session ? 'Go to session' : 'Open');
      open.onclick = () => {
        if (!session) {
          if (row.page) return enter(key).catch(fail);
          // A waiting action belongs to the overview even if this row has a live terminal.
          ++entered;
          return overview(key);
        }
        if (!terminals.has(session.name)) return enter(key).catch(fail);
        visit(session.name, row ? contextOf(name, row, undefined, session.run) : undefined)?.catch?.(fail);
      };
      buttons.append(open);
      item.append(buttons);
      body.append(item);
    }
    inbox.replaceChildren(heading, body);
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
              if (group.hidden) showList(name);
              group.open = true;
              enter(keyOf(name, row.id)).catch(fail);
              card.scrollIntoView({ block: 'nearest' });
            },
          },
          ...row.actions.map((action) => ({
            label: action.title + ' · ' + row.title,
            title: row.id,
            here: keyOf(name, row.id) === here,
            kind: action.page ? 'Open' : terminals.has(action.session) && !actionsOf[action.run]?.many ? 'Go to' : 'Start',
            go: () => begin(name, row, action),
          })),
        ]),
      );
      all.push({ place: true, last: true, label: 'Terminals', kind: 'Open', go: () => enter('').catch(fail) });
      return all.sort((a, b) => !!a.last - !!b.last);
    },
    sender,
    title,
    rename,
    open: (name) => open(name, { run: name }),
    placed: ofRows,
    wide,
    copy: (row, point) => choose(copies(row).map(({ label, go }) => ({ label, go })), point),
    stateOf: (name) => sessions.get(name)?.state ?? 'unknown',
    /** What is known of the row in front. Nothing for the project itself. */
    about() {
      const at = find(here);
      return at && { row: at.row, offers: offers(at.name, at.row), context: contextOf(at.name, at.row) };
    },
    /** What runs in the row in front, or in the project. */
    live() {
      const at = here && find(here);
      return at ? running(at.name, at.row) : here ? [] : ofProject().map((name) => live(name));
    },
    /** Told what is in front: a pane, or the overview of a row or of the project. */
    at(key, pane) {
      if (key !== here && key && !wide(key)) {
        const at = find(key);
        if (at?.group.hidden) showList(at.name);
      }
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
      if (root !== data.root) {
        root = data.root;
        names = JSON.parse(localStorage.getItem('names:' + root) ?? '{}');
      }
      actionsOf = data.actions;
      counts = !!data.app?.activity;
      tmux = !data.hosted && !data.direct;
      const known = new Set([...terminals, ...(data.sessions || []).map((s) => s.name)]);
      for (const [name, s] of sessions) if (!known.has(name) && s.rev <= rev) sessions.delete(name);
      for (const name of titles.keys()) if (!known.has(name) && !opening.has(name)) titles.delete(name);
      const onScreen = new Set([...sessionPanes()].map((p) => p.name));
      for (const name of Object.keys(names)) if (!known.has(name) && !onScreen.has(name)) rename(name);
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
        tabs.replaceChildren();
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
