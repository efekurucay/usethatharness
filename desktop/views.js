const $ = (id) => document.getElementById(id);
const priority = ['unknown', 'idle', 'working', 'done', 'error', 'blocked'];
function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}
function badge(node, state = 'unknown', message = '') {
  node.dataset.state = state;
  node.title = message ? state + ' · ' + message : state;
  node.textContent = state;
}

export function createRail({ api, openPane, start, sessionPanes, focus, fail }) {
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
          group.querySelector('[aria-current]')?.removeAttribute('aria-current');
          card.setAttribute('aria-current', 'true');
          card.scrollIntoView({ block: 'nearest' });
        };
        entry.append(show);
        const first = card.querySelector('button');
        if (first) {
          const run = element('button', first.textContent);
          run.onclick = first.onclick;
          entry.append(run);
        }
        attention.append(entry);
      }
    }
    if (count) attention.prepend(element('h3', 'Needs you (' + count + ')'));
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
    const reload = element('button', 'Refresh');
    const error = element('p', 'View unavailable. Check the project command.');
    error.hidden = true;
    group.append(heading, list, error, reload);
    if (view.add) {
      const add = element('button', actions[view.add].description);
      add.onclick = () =>
        (terminals.has(view.add) ? openPane(view.add, 'attach') : start(view.add)).catch(fail);
      group.append(add);
    }
    loaders.set(group, load);
    $('views').append(group);
    const interval = (view.refreshSeconds || 0) * 1000;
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
      try {
        const result = await api.view(name);
        if (!group.isConnected) return;
        const items = [];
        const current = list.querySelector('[aria-current]')?.dataset.id;
        const fragment = document.createDocumentFragment();
        for (const row of result.rows) {
          const card = element('article');
          card.dataset.id = row.id;
          if (row.id === current) card.setAttribute('aria-current', 'true');
          const tag = element('small');
          const title = element('strong', row.title);
          title.title = row.id;
          card.append(title, tag);
          if (row.detail) card.append(element('p', row.detail));
          for (const action of row.actions) {
            const button = element('button', action.title);
            button.title = [action.run, row.cwd].filter(Boolean).join(' · ');
            button.onclick = () =>
              visit(action.session, { view: name, rowId: row.id, run: action.run, cwd: row.cwd });
            card.append(button);
          }
          fragment.append(card);
          items.push({ row, tag, card });
        }
        if (!items.length) fragment.append(element('p', 'No items'));
        needed = items.some(({ row }) => row.needs);
        error.hidden = true;
        list.replaceChildren(fragment);
        rows.set(group, { name, items });
        schedule();
      } catch {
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
