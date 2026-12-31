import { badge, element, icon, labelStatus } from './views.js';
const api = window.workspace;
const page = document.getElementById('overview');
let markdown, browse;

function link(text, url, className = 'link') {
  const button = element('button', text, className);
  button.title = url;
  button.onclick = () => browse(url);
  return button;
}
function card(className, title, about) {
  const section = element('div', null, className);
  const head = element('div', null, 'head');
  head.append(element('h2', title));
  if (about) head.append(element('span', about));
  section.append(head);
  return section;
}

/** The last lines a program wrote, without the frame it draws and the prompt under them. */
function peek(term, agent) {
  const { active } = term.buffer;
  const lines = [];
  for (let i = active.baseY; i < active.baseY + term.rows; i++) lines.push(active.getLine(i)?.translateToString(true) ?? '');
  const prompt = !agent ? -1 : lines.findLastIndex((line) => /^[\s│┃|]*[›❯>](\s|$)/.test(line));
  return (prompt > 0 ? lines.slice(0, prompt) : lines)
    .map((line) => line.replace(/^[\s│┃]+|[\s│┃]+$/g, ''))
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .slice(-5).join('\n');
}
function ago(at) {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 60) return minutes < 1 ? 'just now' : minutes + ' min ago';
  if (minutes < 1440) return Math.round(minutes / 60) + ' h ago';
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
const top = (mark, title, now) => {
  const line = element('div', null, 'who');
  line.append(icon(mark), element('strong', title), now);
  return line;
};
/** One that runs: how it stands, what it works on and what it last wrote. */
function liveCard({ title, mark: run, agent, state, message, go, pane }) {
  const node = element('button', null, 'agent');
  const now = element('small');
  if (state) node.dataset.state = state;
  badge(now, state, message, state === 'idle' || state === 'unknown' || !state ? (agent ? 'Open' : 'Running') : undefined);
  now.hidden = false;
  const about = element('p');
  const screen = element('pre');
  node.append(top(run, title, now), about, screen);
  node.look = () => {
    const term = pane()?.term;
    const said = message || (agent && term?.said?.replace(/^[^\p{L}\p{N}]+/u, '')) || '';
    if (about.textContent !== said) about.textContent = said;
    about.hidden = !said;
    const text = term ? peek(term, agent) : '';
    if (screen.textContent !== text) screen.textContent = text;
  };
  node.look();
  node.onclick = go;
  return node;
}
/** The last conversation, to go on with. */
function pastLine({ title, mark: run, agent, text, at, go }) {
  const node = element('button', null, 'past');
  const when = element('small');
  node.look = () => {
    const text = at ? ago(at) : '';
    if (when.textContent !== text) when.textContent = text;
  };
  node.look();
  node.title = title + '\n' + (text ?? '');
  node.append(icon(run), element('p', text || 'Last conversation with ' + agent), when, element('span', title.replace(' ' + agent, '')));
  node.onclick = go;
  return node;
}

function starts(list) {
  const line = element('div', null, 'start');
  for (const { title, mark: run, go } of list) {
    const button = element('button');
    if (run) button.append(icon(run));
    button.append(title);
    button.onclick = go;
    line.append(button);
  }
  return line;
}

/** A line for each part and a column for each step, so that the names of the steps stand once. */
function parts({ title, text, steps = [], items }) {
  const section = card('parts', title, text);
  const table = element('div', null, 'track');
  table.style.setProperty('--steps', steps.length);
  if (steps.length) {
    const names = element('div', null, 'names');
    names.append(element('span'), ...steps.map((name) => {
      const label = element('span', name);
      label.title = name;
      return label;
    }));
    table.append(names);
  }
  for (const { title, text, tone, step = 0, note, url } of items) {
    const line = element(url ? 'button' : 'div', null, 'part');
    line.dataset.tone = tone;
    line.title = [title + ': ' + text, note, url && 'Click to open'].filter(Boolean).join('\n');
    const name = element('div');
    name.append(element('strong', title));
    // The columns tell the rest, but not why nothing or no more was reached.
    if (steps.length && (!step || tone === 'wrong' || tone === 'waiting')) name.append(element('small', text, 'said'));
    if (note) name.append(element('small', note));
    line.append(name);
    if (steps.length) {
      if (!url) line.setAttribute('role', 'group');
      line.setAttribute('aria-label', line.title);
      for (const i of steps.keys()) {
        const node = element('i', null, i < step ? 'taken' : '');
        // The last one reached says how it stands there. Those before it are over.
        if (i === step - 1 && tone !== 'done') node.classList.add('reached');
        else if (i < step) node.append(icon('check'));
        line.append(node);
      }
    } else line.append(element('span', text));
    if (url) line.onclick = () => browse(url);
    table.append(line);
  }
  section.append(table);
  return section;
}

function facts(list, title) {
  const section = card('facts', title);
  const table = element('dl');
  for (const { title, text, url, state } of list) {
    const value = element('dd', url ? null : text);
    if (state) value.dataset.state = state;
    if (url) value.append(link(text, url));
    table.append(element('dt', title), value);
  }
  section.append(table);
  return section;
}

/** Kept while the row is on screen again and again: what is left out, and what is read in full. */
const left = new Map();
const opened = new Set();
function notes(key, { title, items: every }, sender, act) {
  const items = every.filter(({ done }) => !done);
  const out = left.get(key) ?? left.set(key, new Set()).get(key);
  for (const id of out) if (!items.some((one) => one.id === id)) out.delete(id);
  const chosen = () => items.filter(({ id }) => !out.has(id));
  const section = card('notes', title, items.length || 'All done');
  const head = section.firstChild;
  const all = element('input');
  all.type = 'checkbox';
  all.title = 'Choose all';
  all.setAttribute('aria-label', all.title);
  if (items.length) head.prepend(all);
  const boxes = [];
  let send = element('div');
  head.append(send);
  function count() {
    all.checked = !out.size;
    all.indeterminate = !!out.size && out.size < items.length;
    if (!items.length) return;
    const next = sender(chosen);
    send.replaceWith(next);
    send = next;
  }
  all.onchange = () => {
    out.clear();
    if (!all.checked) for (const { id } of items) out.add(id);
    for (const { box, id } of boxes) box.checked = !out.has(id);
    count();
  };
  for (const one of [...items, ...every.filter(({ done }) => done)]) {
    const { id, title, text, status, from, place, url, done, action } = one;
    const note = element('article', null, done ? 'done' : '');
    const box = element('input');
    box.type = 'checkbox';
    box.checked = !out.has(id);
    box.setAttribute('aria-label', 'Choose ' + title);
    box.onchange = () => {
      if (box.checked) out.delete(id);
      else out.add(id);
      count();
    };
    if (!done) boxes.push({ box, id });
    const more = element('button', null, 'more');
    more.title = [status?.text, title].filter(Boolean).join(': ');
    const level = element('span', status?.text, 'level');
    if (status) level.dataset.tone = status.tone;
    more.append(level, element('strong', title), element('span', text.replace(/[*`_#>]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 200), 'gist'));
    const bar = element('div', null, 'bar');
    bar.append(done ? icon('check') : box, more);
    if (from) bar.append(url ? link(from, url) : element('span', from));
    if (action) {
      const button = element('button', action.title, 'act');
      button.setAttribute('aria-label', action.title + ' ' + title);
      button.onclick = async () => {
        button.disabled = true;
        await act(one);
        button.disabled = false;
      };
      bar.append(button);
    }
    const full = element('div', null, 'full');
    if (place) {
      const path = element('code', null, 'source');
      const file = place.slice(place.lastIndexOf('/') + 1);
      path.title = place;
      path.append(element('span', place.slice(0, -file.length)), file);
      full.append(path);
    }
    const body = element('div', null, 'prose');
    if (markdown) markdown(body, text);
    else body.textContent = text;
    full.append(body);
    const fold = () => {
      full.hidden = !opened.has(id);
      more.setAttribute('aria-expanded', String(opened.has(id)));
    };
    more.onclick = () => {
      if (!opened.delete(id)) opened.add(id);
      fold();
    };
    fold();
    note.append(bar, full);
    section.append(note);
  }
  count();
  return section;
}

/** What stands where terminals would: how it is going, and what can be started or answered there. */
export function createOverview({ fail, again, browse: open }) {
  browse = open;
  const drawn = new Map();
  import('./editor.bundle.js').then((bundle) => {
    ({ markdown } = bundle);
    drawn.clear();
    again();
  }, () => {});
  // What they write shows while it is written.
  setInterval(() => {
    if (!page.hidden && !document.hidden) for (const node of page.querySelectorAll('.agent, .past')) node.look?.();
  }, 1000);
  let shown;
  return function draw({ key, title, about, row, live, list, sender, act, copy }) {
    const { cwd, facts: known = [], links = [], needs } = row ?? {};
    if (shown !== key) {
      shown = key;
      drawn.clear();
      page.replaceChildren(element('div'));
      page.scrollTop = 0;
    }
    /** Each is made again only when it changed, so that nothing moves under the pointer. */
    const keep = (name, value, make) => {
      if (!value) return drawn.delete(name) && undefined;
      const signature = JSON.stringify(value);
      const last = drawn.get(name);
      if (last?.signature === signature) return last.node;
      const node = make();
      drawn.set(name, { signature, node });
      return node;
    };
    const top = keep('top', [title, about, row?.status, needs, links, cwd, !!row?.copy], () => {
      const node = element('header');
      const text = element('div');
      const detail = element('p', about);
      labelStatus(detail, row?.status);
      text.append(detail, element('h1', title));
      if (needs) text.append(element('p', needs, 'needs'));
      const ways = element('div', null, 'ways');
      for (const { title, url } of links) {
        const button = link(title, url, '');
        button.append(icon('out'));
        ways.append(button);
      }
      if (cwd && api.folder) {
        const button = element('button', 'Folder');
        button.title = 'Open folder';
        button.prepend(icon('folder-icon'));
        button.onclick = () => api.folder(cwd).catch(fail);
        ways.append(button);
      }
      if (row && !row.page && api.copy) {
        const button = element('button', 'Copy…');
        button.onclick = () => {
          const { left, bottom } = button.getBoundingClientRect();
          copy({ x: left, y: bottom + 4 }).catch(fail);
        };
        ways.append(button);
      }
      node.append(text, ways);
      return node;
    });
    const place = (parent, nodes) => {
      const next = nodes.filter(Boolean);
      if (parent.childNodes.length !== next.length || next.some((node, i) => node !== parent.childNodes[i])) parent.replaceChildren(...next);
    };
    const plain = ({ go, pane, context, ...one }) => one;
    // When a conversation was last written changes while it runs, and only its own card tells it.
    const actions = row?.actions.map(({ text, at, ...action }) => action);
    const [mine, rest] = [true, false].map((is) => [live, list].map((all) => all.filter(({ agent }) => !!agent === is)));
    const past = mine[1].filter(({ text, at }) => text || at);
    // What can be started stands in one line: agents first, then the rest.
    const fresh = [...mine[1].filter((one) => !past.includes(one)), ...rest[1]];
    const running = [...mine[0], ...rest[0]];
    const work = [
      keep('start', fresh.length && [fresh.map(plain), actions], () => starts(fresh)),
      keep('cards', running.length && running.map(plain), () => {
        const node = element('div', null, 'grid');
        node.append(...running.map(liveCard));
        return node;
      }),
      keep('past', past.length && [past.map(plain), actions], () => {
        const node = element('div', null, 'pasts');
        node.append(...past.map(pastLine));
        return node;
      }),
    ];
    const said = [
      row && keep('notes', row.notes?.items.length && [row.notes, !!markdown, live.map(({ name, title }) => [name, title]), actions], () => notes(key, row.notes, sender, act)),
    ];
    const details = keep('facts', known.length && known, () => facts(known, 'Details'));
    const side = [row?.parts && keep('parts', row.parts, () => parts(row.parts)), details];
    const beside = !!row?.parts;
    const body = page.firstChild;
    body.classList.toggle('split', beside);
    const columns = keep('columns', true, () => {
      const node = element('div', null, 'columns');
      node.append(element('div'), element('div', null, 'side'), element('div'));
      return node;
    });
    place(columns.children[0], work);
    place(columns.children[1], side);
    place(columns.children[2], said);
    place(body, [top, columns]);
  };
}
