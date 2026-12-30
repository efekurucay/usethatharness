const $ = (id) => document.getElementById(id);
const priority = ['unknown', 'idle', 'working', 'done', 'error', 'blocked'];
function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}
function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}
function badge(node, state = 'unknown', message = '') {
  node.dataset.state = state;
  node.title = message ? state + ' · ' + message : state;
  node.textContent = state;
}

export function createRail({ api, openPage, openPane, start, sessionPanes, focus, fail, refresh }) {
  const sessions = new Map();
  let version = 0,
    selected,
    terminals = new Set(),
    config,
    frame;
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
  function visit(name, context) {
    const pane = [...sessionPanes()].find((p) => p.name === name && (!p.done || !context));
    if (pane) return focus(pane);
    const live = terminals.has(name) || !context;
    (live ? openPane(name, 'attach') : start(name, context)).catch(fail);
  }
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(draw);
  }
  const rows = new Map();
  /** Marks a row, which then shows how to start something in it. */
  function choose(group, card) {
    const before = group.querySelector('article[aria-current]');
    if (before) mark(before, false);
    if (card) mark(card, true);
  }
  function mark(card, current) {
    if (current) card.setAttribute('aria-current', 'true');
    else card.removeAttribute('aria-current');
    card.firstElementChild.setAttribute('aria-expanded', String(current));
  }
  /** The terminals of a row, below it. Drawn anew only when they change: a click must not lose its button. */
  function drawTerminals({ row, card, open }, own) {
    const next = JSON.stringify(own.map((s) => [s.name, s.run, s.state, s.message]));
    if (open.dataset.shown !== next) {
      open.dataset.shown = next;
      open.replaceChildren(
        ...own.map((s) => {
          const line = element('div');
          line.className = 'row';
          line.dataset.name = s.name;
          const show = element('button', s.run || s.name);
          show.title = 'Open ' + s.name;
          show.onclick = () => visit(s.name);
          line.append(show);
          if (s.state !== 'unknown') {
            const tag = element('small');
            badge(tag, s.state, s.message);
            line.append(tag);
          }
          const stop = element('button', '×');
          stop.className = 'stop';
          stop.title = 'Stop ' + s.name;
          stop.setAttribute('aria-label', stop.title);
          stop.onclick = () => api.stop(s.name).then(refresh).catch(fail);
          line.append(stop);
          return line;
        }),
      );
    }
    for (const line of open.children) line.classList.toggle('active', line.dataset.name === selected);
    const live = new Set(own.map((s) => s.name));
    const buttons = card.querySelectorAll('.start button');
    row.actions.forEach((action, i) => (buttons[i].hidden = live.has(action.session)));
  }
  function draw() {
    frame = 0;
    const attention = $('attention');
    attention.replaceChildren();
    const urgent = [...sessions.values()].filter(
      (s) => s.state === 'blocked' || (!s.seen && ['done', 'error'].includes(s.state)),
    );
    let count = urgent.length;
    for (const s of urgent) {
      const button = element('button');
      button.title = s.message || s.name;
      button.append(element('span', s.rowId || s.name), element('small'));
      badge(button.lastChild, s.state, s.message);
      button.onclick = () => visit(s.name);
      attention.append(button);
    }
    for (const [group, { items }] of rows) {
      for (const { row, card } of items) {
        if (!row.needs) continue;
        count++;
        const entry = element('article');
        const show = element('button');
        show.append(element('strong', row.title), element('small', row.needs));
        show.onclick = () => {
          group.open = true;
          if (row.page) card.querySelector('.title').click();
          else choose(group, card);
          card.scrollIntoView({ block: 'nearest' });
        };
        entry.append(show);
        const first = card.querySelector('.start button');
        if (first) {
          const run = element('button', first.textContent);
          run.onclick = first.onclick;
          entry.append(run);
        }
        attention.append(entry);
      }
    }
    if (count) attention.prepend(element('h3', 'Needs you (' + count + ')'));
    const placed = new Set();
    for (const { name, items } of rows.values()) {
      for (const item of items) {
        const own = [...sessions.values()].filter(
          (s) => s.view === name && s.rowId === item.row.id && terminals.has(s.name),
        );
        for (const s of own) placed.add(s.name);
        drawTerminals(item, own);
      }
    }
    for (const line of $('sessions').children) line.hidden = placed.has(line.dataset.name);
    $('sessions-title').hidden = !$('sessions').querySelector('.row:not([hidden])');
    for (const line of $('sessions').children) {
      const s = sessions.get(line.dataset.name);
      let tag = line.querySelector('small');
      if (!s || s.state === 'unknown') {
        tag?.remove();
        continue;
      }
      if (!tag) {
        tag = element('small');
        line.append(tag);
      }
      badge(tag, s.state, s.message);
    }
    const tabs = new Map();
    for (const p of sessionPanes()) {
      const button = p.tab.button;
      const s = sessions.get(p.name);
      // One found again does not know its row by itself.
      if (!p.context && s?.rowId && s.run) {
        p.context = { view: s.view, rowId: s.rowId, run: s.run };
        if (p.tab.last === p) button.textContent = s.rowId + ' · ' + s.run;
      }
      if (!tabs.has(button) || priority.indexOf(s?.state) > priority.indexOf(tabs.get(button)?.state))
        tabs.set(button, s);
    }
    for (const [button, s] of tabs) {
      if (s && s.state !== 'unknown') button.dataset.state = s.state;
      else delete button.dataset.state;
      button.title = [button.textContent, s?.state, s?.message].filter(Boolean).join(' · ');
    }
    const byRow = new Map();
    for (const s of sessions.values()) {
      if (!s.view || !s.rowId || s.state === 'unknown') continue;
      const key = JSON.stringify([s.view, s.rowId]);
      if (priority.indexOf(s.state) > priority.indexOf(byRow.get(key)?.state)) byRow.set(key, s);
    }
    for (const { name, items } of rows.values()) {
      for (const { row, tag } of items) {
        let state = byRow.get(JSON.stringify([name, row.id]));
        for (const action of row.actions) {
          const s = sessions.get(action.session);
          if (s && s.state !== 'unknown' && priority.indexOf(s.state) > priority.indexOf(state?.state))
            state = s;
        }
        badge(tag, state?.state || row.state || 'unknown', state?.message);
        tag.hidden = tag.dataset.state === 'unknown';
      }
    }
  }
  const loaders = new Map();
  function addView(name, view, actions, needed) {
    const group = element('details');
    const heading = element('summary', view.title);
    const list = element('div');
    const reload = element('button');
    reload.append(icon('refresh-icon'));
    reload.title = 'Refresh ' + view.title;
    reload.setAttribute('aria-label', reload.title);
    const error = element('p', 'View unavailable. Check the project command.');
    error.hidden = true;
    group.append(heading, list, error, reload);
    if (view.add) {
      const add = element('button');
      add.className = 'add';
      add.append(icon('plus'));
      add.title = actions[view.add].description;
      add.setAttribute('aria-label', add.title);
      add.onclick = () =>
        (terminals.has(view.add) ? openPane(view.add, 'attach') : start(view.add)).catch(fail);
      group.append(add);
    }
    loaders.set(group, load);
    $('views').append(group);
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
        const current = list.querySelector('article[aria-current]')?.dataset.id;
        const fragment = document.createDocumentFragment();
        for (const row of result.rows) {
          const card = element('article');
          card.dataset.id = row.id;
          const show = element('button');
          show.className = 'title';
          show.title = [row.title, row.detail].filter(Boolean).join('\n');
          const tag = element('small');
          show.append(element('strong', row.title), tag);
          if (row.detail) show.append(element('span', row.detail));
          show.onclick = () => {
            choose(group, !row.page && card.hasAttribute('aria-current') ? null : card);
            if (row.page) openPage(name, row);
          };
          const open = element('div');
          const begin = element('div');
          begin.className = 'start';
          for (const action of row.actions) {
            const button = element('button', action.title);
            button.title = [action.run, row.cwd].filter(Boolean).join(' · ');
            button.onclick = () =>
              visit(action.session, { view: name, rowId: row.id, run: action.run, cwd: row.cwd });
            begin.append(button);
          }
          card.append(show, open, begin);
          mark(card, row.id === current);
          fragment.append(card);
          items.push({ row, tag, card, open });
        }
        if (!items.length) fragment.append(element('p', 'No items'));
        needed = items.some(({ row }) => row.needs);
        error.hidden = true;
        list.replaceChildren(fragment);
        rows.set(group, { name, items });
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
    if (interval || needed) load();
  }
  window.addEventListener('focus', () => {
    const current = sessions.get(selected);
    if (current) {
      current.seen = true;
      schedule();
    }
  });
  return {
    reload() {
      for (const load of loaders.values()) load();
    },
    /** What the commands can find: every row, and what can be done with it. */
    items() {
      return [...rows].flatMap(([group, { items }]) =>
        items.flatMap(({ row, card }) => [
          {
            label: row.title,
            kind: group.firstElementChild.textContent,
            go() {
              group.open = true;
              if (row.page) card.querySelector('.title').click();
              else choose(group, card);
              card.scrollIntoView({ block: 'nearest' });
            },
          },
          ...[...card.querySelectorAll('.start button')].map((button) => ({
            label: row.title + ' · ' + button.textContent,
            kind: 'Open',
            go: button.onclick,
          })),
        ]),
      );
    },
    get version() {
      return version;
    },
    event(item) {
      record(item, ++version, [...sessionPanes()].find((p) => p.name === item.name)?.context);
      schedule();
    },
    focus(pane) {
      selected = pane.name;
      const current = sessions.get(selected);
      if (current) current.seen = true;
      schedule();
    },
    update(data, rev) {
      terminals = new Set(data.terminals);
      const known = new Set([...terminals, ...(data.sessions || []).map((s) => s.name)]);
      for (const [name, s] of sessions) if (!known.has(name) && s.rev <= rev) sessions.delete(name);
      for (const item of data.sessions || []) record(item, rev);
      const next = JSON.stringify(data.views || {});
      if (next !== config) {
        config = next;
        for (const group of $('views').children) group.dispatchEvent(new Event('dispose'));
        $('views').replaceChildren();
        const needed = new Set();
        for (const { name, items } of rows.values())
          if (items.some(({ row }) => row.needs)) needed.add(name);
        rows.clear();
        loaders.clear();
        for (const [name, view] of Object.entries(data.views || {}))
          addView(name, view, data.actions, needed.has(name));
      }
      schedule();
    },
  };
}
