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
  let told;
  /** What is in front, for a project that keeps account of it. */
  function tellPlace() {
    if (!counts || !api.at) return;
    const at = here && find(here);
    // Not read yet.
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
      if (group.hasAttribute('data-icon')) {
        const open = group.querySelector('.place');
        if (count) open.dataset.state = 'blocked';
        else delete open.dataset.state;
        if (items.some(({ row }) => keyOf(name, row.id) === here)) open.setAttribute('aria-current', 'true');
        else open.removeAttribute('aria-current');
        continue;
      }
      const waiting = group.querySelector('summary b');
      waiting.textContent = count || '';
      waiting.title = count + ' waiting';
    }
    const own = ofProject();
    const home = $('home');
    const lists = $('lists');
    const page = wide(here);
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
  /** A page of the project itself, which has no use for the lists beside it. */
  const wide = (key) => [...rows].some(([group, { name, items }]) =>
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
    group.append(heading, list, error);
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
        fail(Error(view.title + ' could not be read. Check the project command.'));
      };
      group.append(open);
      list.hidden = true;
    } else group.append(reload);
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
        error.hidden = !!view.icon;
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
            kind: terminals.has(action.session) ? 'Go to' : 'Start',
            go: () => begin(name, row, action),
          })),
        ]),
      );
      all.push({ place: true, last: true, label: 'Terminals', kind: 'Open', go: () => enter('').catch(fail) });
      return all.sort((a, b) => !!a.last - !!b.last);
    },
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
        $('lists').hidden = !list;
        $('lists').lastElementChild.textContent = $('lists').title = list?.title ?? '';
        first = Promise.all(
          views.map(([name, view]) => addView(name, view, data.actions, needed.has(name))),
        );
      }
      schedule();
    },
  };
}
