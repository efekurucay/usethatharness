import { spaceOf } from './panes.js';
const $ = (id) => document.getElementById(id);
const priority = ['unknown', 'idle', 'working', 'done', 'error', 'blocked'];
const words = { working: 'Working', blocked: 'Needs you', done: 'Done', error: 'Failed' };
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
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
  const begin = (view, row, action) => visit(action.session, contextOf(view, row, action))?.catch?.(fail);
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
        mark: markOf(action.run),
        runs: terminals.has(action.session),
        go: () => begin(view, row, action),
      }));
  /** The state to tell of a row or of the project: the one that matters most. */
  const waits = (s) => s.state === 'blocked' || (!s.seen && ['done', 'error'].includes(s.state));
  const shown = (s) => (['done', 'error'].includes(s.state) && s.seen ? 'idle' : s.state);
  const strongest = (list) =>
    list.reduce((a, b) => (priority.indexOf(shown(b)) > (a ? priority.indexOf(shown(a)) : 0) ? b : a), undefined);
  const inRow = (view, row) => {
    const names = new Set(row.actions.map((action) => action.session));
    return [...sessions.values()].filter((s) => names.has(s.name) || (s.view === view && s.rowId === row.id));
  };
  /** What runs in a row: its actions, and the shells opened beside them. */
  const running = (view, row) => {
    const names = new Set(row.actions.map((action) => action.session));
    const shells = [...sessions.values()].filter((s) => !names.has(s.name) && s.view === view && s.rowId === row.id);
    return [...row.actions.map(({ session }) => session), ...shells.map(({ name }) => name)]
      .filter((name) => terminals.has(name))
      .map((name) => ({ name, action: row.actions.find((action) => action.session === name) }));
  };
  /** The terminals that a row stands for. */
  function ofRows() {
    const names = new Set();
    for (const { items } of rows.values())
      for (const { row } of items) for (const { session } of row.actions) names.add(session);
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
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function draw() {
    frame = 0;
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
    for (const [group, { name, items }] of rows) {
      let count = 0;
      for (const { row, card, tag, marks } of items) {
        const current = keyOf(name, row.id) === here;
        if (current) card.setAttribute('aria-current', 'true');
        else card.removeAttribute('aria-current');
        const s = strongest(inRow(name, row));
        const state = s && words[shown(s)] ? shown(s) : row.state;
        badge(tag, state, s?.message);
        if (row.needs || state === 'blocked') count++;
        const live = running(name, row).map(({ action }) => markOf(action?.run ?? 'shell'));
        card.toggleAttribute('data-open', live.length > 0);
        const now = live.join();
        if (marks.dataset.now !== now) {
          marks.dataset.now = now;
          marks.replaceChildren(...new Set(live).values().map(icon));
        }
      }
      const waiting = group.querySelector('summary b');
      waiting.textContent = count || '';
      waiting.title = count + ' waiting';
    }
    const own = ofProject();
    const home = $('home');
    if (here) home.removeAttribute('aria-current');
    else home.setAttribute('aria-current', 'true');
    home.querySelector('span').textContent = own.length || '';
    badge(home.querySelector('small'), shown(strongest(own.flatMap((name) => sessions.get(name) ?? [])) ?? {}));
    changed();
  }
  async function menuOf(view, row, point) {
    const entries = [
      ...offers(view, row).map(({ title, runs, go }) => ({ label: runs ? 'Go to ' + title : title, go })),
      ...(row.cwd ? [{ label: 'New shell', go: () => shell(undefined, contextOf(view, row)).catch(fail) }] : []),
      {},
      ...(row.links ?? []).map(({ title, url }) => ({ label: title, go: () => api.link(url) })),
      ...(row.cwd ? [{ label: 'Open folder', go: () => api.folder(row.cwd).catch(fail) }] : []),
      ...(row.page ? [] : [{ label: 'Copy ' + row.id, go: () => api.copy(row.id) }]),
      {},
      ...row.actions
        .filter((action) => action.menu)
        .map((action) => ({ label: action.title, go: () => begin(view, row, action) })),
    ];
    entries[await api.menu(entries.map(({ label }) => label ?? null), point)]?.go();
  }
  function addView(name, view, actions, needed) {
    const group = element('details');
    const heading = element('summary', view.title);
    heading.append(element('b'));
    const list = element('div');
    const reload = element('button');
    reload.append(icon('refresh-icon'));
    reload.title = 'Refresh ' + view.title;
    reload.setAttribute('aria-label', reload.title);
    const error = element('p', 'Could not be read. Check the project command.');
    error.hidden = true;
    group.append(heading, list, error, reload);
    if (view.add) {
      const add = element('button', null, 'add');
      add.append(icon('plus'));
      add.title = actions[view.add].description;
      add.setAttribute('aria-label', add.title);
      add.onclick = () =>
        (terminals.has(view.add) ? openPane(view.add, 'attach') : start(view.add)).catch(fail);
      group.append(add);
    }
    loaders.set(group, load);
    /** A view that is one row of its own name is a place, not a list. It stands below. */
    function settle(alone) {
      group.toggleAttribute('data-alone', alone);
      const parent = $(alone ? 'places' : 'views');
      if (group.parentElement === parent) return;
      if (alone) parent.prepend(group);
      else parent.append(group);
      localStorage.setItem('alone:' + name, alone ? '1' : '');
    }
    settle(!!localStorage.getItem('alone:' + name));
    const interval = (view.refreshSeconds || 0) * 1000;
    // One that is kept fresh is there to be looked at.
    group.open = interval > 0;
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
      reload.disabled = true;
      if (!rows.has(group)) list.replaceChildren(element('p', 'Loading…'));
      try {
        const result = await api.view(name);
        if (!group.isConnected) return;
        const items = [];
        const fragment = document.createDocumentFragment();
        // What waits for the person comes first.
        for (const row of result.rows.toSorted((a, b) => !!b.needs - !!a.needs)) {
          const card = element('article');
          card.dataset.id = row.id;
          const show = element('button', null, 'title');
          show.title = [row.title, row.needs, row.detail].filter(Boolean).join('\n');
          const tag = element('small');
          const marks = element('i');
          const about = row.needs ?? row.detail;
          show.append(element('strong', row.title), tag, element('span', about, row.needs ? 'needs' : ''), marks);
          show.onclick = () => enter(keyOf(name, row.id)).catch(fail);
          card.oncontextmenu = (event) => {
            event.preventDefault();
            // The key of the menu tells no place of the pointer.
            const { left, bottom } = show.getBoundingClientRect();
            const keyboard = event.button !== 2;
            menuOf(name, row, keyboard ? { x: left + 16, y: bottom } : undefined).catch(fail);
          };
          card.append(show);
          fragment.append(card);
          items.push({ row, tag, card, marks });
        }
        settle(items.length === 1 && items[0].row.title === view.title);
        if (!items.length) fragment.append(element('p', 'None yet'));
        needed = items.some(({ row }) => row.needs);
        error.hidden = true;
        const before = rows.get(group);
        list.replaceChildren(fragment);
        rows.set(group, { name, items });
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
        error.hidden = false;
      } finally {
        reload.disabled = false;
        if (!group.isConnected) return;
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
  $('home').onclick = () => enter('').catch(fail);
  window.addEventListener('focus', () => {
    const current = sessions.get(selected);
    if (current) {
      current.seen = true;
      schedule();
    }
  });
  let first;
  return {
    enter,
    /** When every view that is kept fresh has been read once. */
    get read() {
      return first;
    },
    reload() {
      for (const load of loaders.values()) load();
    },
    /** What a view adds rows with has ended well: go to what it made. */
    added(run) {
      const view = Object.entries(JSON.parse(config)).find(([, { add }]) => add === run)?.[0];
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
            kind: group.hasAttribute('data-alone') ? 'Open' : group.firstElementChild.firstChild.data,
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
            kind: terminals.has(action.session) ? 'Go to' : 'Start',
            go: () => begin(name, row, action),
          })),
        ]),
      );
      all.push({ place: true, label: 'Project folder', kind: 'Open', go: () => enter('').catch(fail) });
      return all;
    },
    placed: ofRows,
    stateOf: (name) => sessions.get(name)?.state ?? 'unknown',
    /** What is known of the row in front. Nothing for the project itself. */
    about() {
      const at = find(here);
      return at && { row: at.row, offers: offers(at.name, at.row), context: contextOf(at.name, at.row) };
    },
    /** Told what is in front: a pane, or the overview of a row or of the project. */
    at(key, pane) {
      here = key;
      selected = pane?.name;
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
      const known = new Set([...terminals, ...(data.sessions || []).map((s) => s.name)]);
      for (const [name, s] of sessions) if (!known.has(name) && s.rev <= rev) sessions.delete(name);
      for (const item of data.sessions || []) record(item, rev);
      const next = JSON.stringify(data.views || {});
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
        first = Promise.all(
          Object.entries(data.views || {}).map(([name, view]) => addView(name, view, data.actions, needed.has(name))),
        );
      }
      schedule();
    },
  };
}
