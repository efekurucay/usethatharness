import { active, fileTab, focus, remove, sessionPanes, spaceOf } from './panes.js';
import { icon } from './views.js';
import { ask } from './ask.js';
import { edit, markdown, syntax } from './editor.bundle.js';

const api = window.workspace;
const $ = (id) => document.getElementById(id);
const key = (context) => context ? JSON.stringify([context.view, context.rowId]) : '';
const join = (dir, name) => dir === '.' ? name : dir + '/' + name;
const parent = (name) => name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '.';
const normalize = (s) => s.toLowerCase().replace(/ı|i\u0307/g, 'i');
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(text, click) {
  const b = node('button', text);
  b.onclick = click;
  return b;
}
function fuzzy(name, query) {
  let at = -1, score = name.length;
  for (const letter of query) {
    const next = name.indexOf(letter, at + 1);
    if (next < 0) return Infinity;
    score += next === at + 1 ? 0 : next - at + 8;
    at = next;
  }
  return score;
}

export function createFiles(project, fail, layout, current) {
  const panel = $('files'), bar = $('files-split'), toggle = $('files-toggle'), list = $('file-list');
  const filter = $('file-filter'), ignored = $('ignored'), base = $('file-base');
  const quick = $('quick'), input = quick.firstElementChild, results = quick.lastElementChild;
  const settings = 'files:' + project;
  const saved = JSON.parse(localStorage.getItem(settings) || '{}');
  const documents = new Set(), watching = new Map(), expanded = new Set(['.']);
  const folders = new Map(), states = new Map(), deleted = new Map(), jobs = new Set();
  let context, width = saved.width || 288, changes = false, repos = [], sequence = 0, refreshTimer;
  const run = (op, params, ctx = context) => api.files(op, { cwd: ctx?.cwd, ...params });
  const cancel = (id) => api.files('cancel', { id });
  const tabKey = (ctx) => JSON.stringify(['files', project, key(ctx), ctx?.cwd]);
  const visited = new Set();
  let ready = false;
  function rememberTabs(ctx) {
    const names = [...documents].filter(d => tabKey(d.context) === tabKey(ctx)).map(d => d.name);
    if (names.length) localStorage.setItem(tabKey(ctx), JSON.stringify(names));
    else localStorage.removeItem(tabKey(ctx));
  }
  async function reopen(ctx, drafts = []) {
    const id = tabKey(ctx);
    if (visited.has(id)) return;
    visited.add(id);
    const names = JSON.parse(localStorage.getItem(id) || '[]');
    for (const name of names) {
      if (tabKey(context) !== id || opening) break;
      if (find(name, ctx) || drafts.some(d => d.name === name && tabKey(d.context) === id)) continue;
      // The file can have moved or disappeared while the window was closed.
      await open(name, ctx, true, null, null, null, true).catch(() => {});
    }
  }
  function watch(name, folder, ctx, update) {
    const id = ++sequence;
    let timer;
    watching.set(id, () => {
      clearTimeout(timer);
      timer = setTimeout(update, folder ? 350 : 100);
    });
    run('watch', { name, folder, id }, ctx).catch(() => {});
    return () => {
      clearTimeout(timer);
      watching.delete(id);
      cancel(id);
    };
  }
  function remember() {
    localStorage.setItem(settings, JSON.stringify({ width, open: !panel.hidden }));
    panel.style.width = width + 'px';
    bar.ariaValueNow = String(width);
  }
  function resize(value) {
    width = Math.max(208, Math.min(650, value));
    remember();
  }
  bar.onpointerdown = (e) => bar.setPointerCapture(e.pointerId);
  bar.onpointermove = (e) => {
    if (bar.hasPointerCapture(e.pointerId)) resize($('work').getBoundingClientRect().right - e.clientX);
  };
  bar.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') resize(width + (e.key === 'ArrowLeft' ? 20 : -20));
  };
  function clear() {
    clearTimeout(refreshTimer);
    for (const id of jobs) cancel(id);
    jobs.clear();
    for (const folder of folders.values()) folder.stop?.();
    folders.clear();
    states.clear();
    deleted.clear();
    repos = [];
    list.replaceChildren();
    $('changes-count').textContent = '0';
  }
  function show(open) {
    panel.hidden = bar.hidden = !open;
    toggle.ariaExpanded = String(open);
    remember();
    if (open) refresh();
    else clear();
    layout();
  }
  toggle.hidden = false;
  toggle.onclick = () => show(panel.hidden);
  function select(next) {
    const name = active?.document?.name;
    const selected = list.querySelector('[aria-selected=true]');
    if (selected?.dataset.name !== name) {
      if (selected) selected.ariaSelected = 'false';
      const button = name && list.querySelector('[data-name="' + CSS.escape(name) + '"]');
      if (button) button.ariaSelected = 'true';
    }
    if (key(context) === key(next) && context?.cwd === next?.cwd) return;
    if (opening) cancel(opening);
    opening = null;
    context = next;
    if (ready) reopen(next ?? null).catch(fail);
    expanded.clear();
    expanded.add('.');
    filter.value = '';
    clear();
    if (quick.open) quick.close();
    if (!panel.hidden) refresh();
  }
  function schedule() {
    clearTimeout(refreshTimer);
    if (!panel.hidden) refreshTimer = setTimeout(refresh, 220);
  }
  async function task(op, params = {}) {
    const id = ++sequence;
    jobs.add(id);
    try {
      const value = await run(op, { ...params, id });
      if (jobs.has(id)) return value;
    } catch (error) {
      if (jobs.has(id)) throw error;
    } finally {
      jobs.delete(id);
    }
  }
  async function loadFolder(name) {
    const folder = await task('list', { name });
    if (!folder || !expanded.has(name)) return;
    folder.rows.sort((a, b) => b.folder - a.folder || a.name.localeCompare(b.name));
    folders.get(name)?.stop?.();
    folder.stop = watch(name, true, context, schedule);
    folders.set(name, folder);
    draw();
  }
  async function refresh() {
    if (panel.hidden) return;
    for (const id of jobs) cancel(id);
    jobs.clear();
    for (const name of expanded) loadFolder(name).catch(fail);
    try {
      const roots = await task('repos');
      if (!roots) return;
      const since = changes && !!base.selectedIndex;
      const found = [];
      for (const repo of roots) {
        const result = await task('changes', { repo, since }).catch(() => ({
          repo, changes: [], error: since ? 'No upstream default branch' : 'Git unavailable',
        }));
        if (!result) return;
        found.push(result);
      }
      repos = found;
      states.clear();
      deleted.clear();
      let count = 0;
      for (const repo of repos) {
        count += repo.changes.length;
        for (const row of repo.changes) {
          const file = join(repo.repo, row.name);
          if (row.state === 'D') {
            const dir = parent(file);
            if (!deleted.has(dir)) deleted.set(dir, []);
            deleted.get(dir).push({ file, ...row, repo: repo.repo, base: repo.base });
          }
          for (let name = file; name !== '.'; name = parent(name)) {
            const value = states.get(name);
            states.set(name, value && value !== row.state ? 'M' : row.state);
          }
        }
      }
      $('changes-count').textContent = count;
      draw();
    } catch (error) { fail(error); }
  }
  function expand(name) {
    if (!expanded.has(name)) {
      expanded.add(name);
      loadFolder(name).catch(fail);
    } else {
      for (const dir of expanded) {
        if (dir !== name && !dir.startsWith(name + '/')) continue;
        expanded.delete(dir);
        folders.get(dir)?.stop?.();
        folders.delete(dir);
      }
    }
    draw();
  }
  function entry(name, label, depth, folder, change) {
    const ctx = context;
    const b = button(null, async (e) => {
      try {
        if (folder) return expand(name);
        if (!change && (await run('info', { name }, ctx)).folder) return expand(name);
        if (ctx === context) await open(name, ctx, e.detail > 1, change);
      } catch (error) { fail(error); }
    });
    b.dataset.name = b.title = name;
    b.setAttribute('role', 'treeitem');
    b.ariaLevel = String(depth + 1);
    b.ariaSelected = String(active?.document?.name === name);
    b.style.paddingLeft = (8 + depth * 14) + 'px';
    b.oncontextmenu = (e) => {
      e.preventDefault();
      menu(name, ctx).catch(fail);
    };
    const state = states.get(name);
    if (state) b.dataset.git = state;
    const kind = folder ? 'folder-icon' : /\.md$/i.test(name) ? 'file-icon' :
      /\.(png|svg|jpe?g|webp|gif)$/i.test(name) ? 'image-icon' : 'source-icon';
    const mark = icon(kind);
    if (folder) b.ariaExpanded = String(expanded.has(name));
    const title = node('span', label);
    b.append(mark, title);
    if (change) {
      const add = node('small', '+' + (change.add ?? '…'), 'added');
      b.append(add, node('small', '−' + (change.del ?? 0), 'removed'));
      if (change.add == null) counts.observe(b);
    }
    if (state) b.append(node('b', state));
    const more = node('i', '···', 'file-more');
    more.title = 'File menu';
    more.onclick = (e) => {
      e.stopPropagation();
      b.oncontextmenu(e);
    };
    b.append(more);
    b.ondblclick = () => find(name, context)?.keep();
    return b;
  }
  const counts = new IntersectionObserver((rows) => {
    for (const { target, isIntersecting } of rows) {
      if (!isIntersecting) continue;
      counts.unobserve(target);
      task('count', { name: target.dataset.name }).then((n) => {
        if (n != null) target.querySelector('small').textContent = '+' + n;
      }).catch(() => {});
    }
  }, { root: list });
  let shown = 160;
  list.onscroll = () => {
    if (list.scrollTop + list.clientHeight > list.scrollHeight - 120 && list.lastElementChild?.className === 'more-files') {
      shown += 160;
      draw();
    }
  };
  function draw() {
    counts.disconnect();
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.name;
    const fragment = document.createDocumentFragment();
    let items = 0;
    const heading = (repo) => {
      const h = node('div', repo.repo === '.' ? (context?.cwd || project).split(/[\\/]/).pop() : repo.repo, 'repo');
      h.append(node('span', repo.branch || repo.error));
      fragment.append(h);
    };
    if (changes) {
      if (!repos.length) fragment.append(node('p', 'No repository found'));
      for (const repo of repos) {
        heading(repo);
        if (!repo.changes.length && !repo.error) fragment.append(node('p', 'No changes'));
        for (const row of repo.changes) {
          if (++items > shown) break;
          fragment.append(entry(join(repo.repo, row.name), row.name, 0, false, { ...row, repo: repo.repo, base: repo.base }));
        }
        if (items > shown) break;
      }
    } else {
      const needle = normalize(filter.value);
      const visit = (dir, depth) => {
        const folder = folders.get(dir);
        if (!folder) return;
        for (const row of folder.rows) {
          if (items > shown) break;
          if (row.ignored && !ignored.checked) continue;
          const name = join(dir, row.name);
          const repo = repos.find((r) => r.repo === name);
          if (normalize(name).includes(needle)) {
            if (++items > shown) break;
            const b = entry(name, row.name, depth, row.folder || expanded.has(name));
            if (repo) b.append(node('small', repo.branch));
            fragment.append(b);
          }
          if (expanded.has(name)) visit(name, depth + 1);
        }
        for (const change of deleted.get(dir) || []) {
          if (!normalize(change.file).includes(needle)) continue;
          if (++items > shown) break;
          fragment.append(entry(change.file, change.file.split('/').pop(), depth, false, change));
        }
        if (folder.cut) fragment.prepend(node('p', 'Showing the first 5,000 entries'));
      };
      const root = repos.find((r) => r.repo === '.');
      if (root) heading(root);
      visit('.', 0);
    }
    if (items > shown) fragment.append(node('p', 'More files…', 'more-files'));
    const top = list.scrollTop;
    list.replaceChildren(fragment);
    list.scrollTop = top;
    const buttons = list.querySelectorAll('button');
    const selected = [...buttons].find((b) => b.dataset.name === focused) || buttons[0];
    for (const b of buttons) b.tabIndex = b === selected ? 0 : -1;
    if (focused) selected?.focus({ preventScroll: true });
  }
  list.onkeydown = (e) => {
    const b = e.target, name = b.dataset.name;
    if (!name) return;
    const all = [...list.querySelectorAll('button')];
    const i = all.indexOf(b);
    if (e.key === 'ArrowRight' && b.ariaExpanded === 'false' || e.key === 'ArrowLeft' && b.ariaExpanded === 'true')
      return b.click();
    const next = { ArrowDown: all[i + 1], ArrowRight: all[i + 1], ArrowUp: all[i - 1],
      ArrowLeft: all.find((one) => one.dataset.name === parent(name)), Home: all[0], End: all.at(-1) }[e.key];
    if (!next) return;
    e.preventDefault();
    b.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  };
  function tab(diff) {
    changes = diff;
    $('tree-tab').ariaSelected = String(!diff);
    $('changes-tab').ariaSelected = String(diff);
    $('file-tools').hidden = diff;
    base.hidden = !diff;
    draw();
    refresh();
  }
  $('tree-tab').onclick = () => tab(false);
  $('changes-tab').onclick = () => tab(true);
  panel.firstElementChild.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      tab(!changes);
      $(changes ? 'changes-tab' : 'tree-tab').focus();
    }
  };
  base.onchange = refresh;
  filter.oninput = ignored.onchange = draw;
  $('file-menu').onclick = () => menu('.', context).catch(fail);

  async function search() {
    quick.showModal();
    input.value = '';
    input.focus();
    results.textContent = 'Looking for files…';
    const id = ++sequence;
    quick.onclose = () => cancel(id);
    const roots = await run('repos', { id });
    if (!roots) return;
    const names = new Set();
    for (const repo of roots) {
      if (!quick.open) return;
      for (const name of await run('quick', { repo, id }) || []) names.add(join(repo, name));
    }
    if (!roots.length) {
      const folder = await run('list', { id });
      for (const row of folder?.rows || []) if (!row.folder) names.add(row.name);
    }
    if (!quick.open) return;
    const index = [...names].map((name) => ({ name, value: normalize(name) }));
    let selected;
    input.oninput = () => {
      const query = normalize(input.value);
      const matches = [];
      for (const item of index) {
        item.score = fuzzy(item.value, query);
        if (item.score < Infinity) matches.push(item);
        if (!query && matches.length === 80) break;
      }
      results.replaceChildren();
      for (const { name } of matches.sort((a, b) => a.score - b.score).slice(0, 80))
        results.append(button(name, () => {
          quick.close();
          open(name, context, true).catch(fail);
        }));
      selected = results.firstElementChild;
      if (selected) selected.className = 'selected';
      else results.textContent = 'No matching files';
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') return selected?.click();
      if (!selected || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      selected.className = '';
      selected = (e.key === 'ArrowDown' ? selected.nextElementSibling : selected.previousElementSibling) || selected;
      selected.className = 'selected';
      selected.scrollIntoView({ block: 'nearest' });
    };
    input.oninput();
  }

  const find = (name, ctx) => [...documents].find((d) => d.name === name && key(d.context) === key(ctx) && d.context?.cwd === ctx?.cwd);
  function draft(d) {
    const { name, context, text, item, dirty } = d;
    d.pane.tab.button.classList.toggle('dirty', dirty);
    d.pane.tab.button.ariaLabel = name + (dirty ? ', unsaved changes' : '');
    api.editing([...documents].some((one) => one.dirty));
    const revision = d.revision = (d.revision || 0) + 1;
    const params = { name, context, hash: item.hash, text: dirty ? text : undefined };
    d.pending = (d.pending || Promise.resolve()).catch(fail).then(() => {
      if (revision === d.revision) return run('draft', params, context);
    });
    d.pending.catch(fail);
    return d.pending;
  }
  function changed(d, text) {
    d.keep();
    d.text = text;
    d.dirty = text !== d.item.text;
    draft(d);
    if (!d.dirty && d.disk?.text != null) queueMicrotask(() => {
      if (documents.has(d) && !d.dirty && d.disk) reload(d, d.disk);
    });
  }
  function reload(d, item) {
    d.disk = null;
    d.item = item;
    d.text = item.text;
    d.dirty = false;
    d.compare = false;
    d.history = null;
    render(d, true);
    return draft(d);
  }
  function conflict(d, item) {
    d.disk = item;
    const warning = d.warning;
    warning.hidden = false;
    warning.replaceChildren('Changed on disk');
    if (item?.text != null) {
      warning.append(button('Compare', () => {
        d.compare = true;
        d.split = true;
        render(d);
      }), button('Reload', () => reload(d, item)));
      if (!item.reason) warning.append(button('Keep mine', () => {
        d.item = item;
        d.disk = null;
        d.compare = false;
        d.dirty = d.text !== item.text;
        draft(d);
        render(d);
      }));
    }
  }
  async function check(d) {
    if (d.saving || !documents.has(d)) return;
    try {
      const item = await run('read', { name: d.name, id: d.id }, d.context);
      if (!item || !documents.has(d) || d.saving) return;
      if (item.hash === d.item.hash && item.reason === d.item.reason) {
        if (d.disk) {
          d.disk = null;
          d.compare = false;
          render(d);
        }
        return;
      }
      if (d.dirty) conflict(d, item);
      else await reload(d, item);
    } catch {
      if (documents.has(d)) conflict(d, { reason: 'File unavailable' });
    }
  }
  async function save(d) {
    if (d.saving || !d.dirty) return !d.dirty;
    d.saving = true;
    try {
      const text = d.text;
      const result = await run('save', { name: d.name, text, hash: d.item.hash }, d.context);
      if (result.conflict) {
        conflict(d, result.conflict);
        focus(d.pane);
        return false;
      }
      d.item = { ...result, indent: d.item.indent };
      d.dirty = d.text !== text;
      d.warning.hidden = true;
      d.disk = null;
      await draft(d);
      schedule();
      return !d.dirty;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      d.saving = false;
      check(d);
    }
  }
  function render(d, reset = false) {
    const { item, name, pane, editor } = d;
    const area = pane.el;
    const view = editor?.view;
    if (view) {
      d.scroll = (area.querySelector('.cm-mergeView') || view.scrollDOM).scrollTop;
      d.anchor = view.state.selection.main.head;
      if (!reset) d.history = editor.history();
      editor.destroy();
      d.editor = null;
    }
    const tools = node('div', null, 'file-bar');
    const label = button(name, () => api.copy(item.file));
    label.title = 'Copy path · ' + item.file;
    tools.append(label);
    d.warning = node('div', null, 'disk');
    d.warning.setAttribute('role', 'status');
    d.warning.hidden = true;
    const body = node('div', null, 'file-body');
    area.replaceChildren(tools, d.warning, body);
    if (d.disk) conflict(d, d.disk);
    if (item.reason) {
      const note = node('div', 'Read only · ' + item.reason + ' · ' + (item.kind || 'file') + ' · ' + item.size.toLocaleString() + ' bytes', 'file-note');
      body.before(note);
    }
    if (item.image) {
      const img = node('img');
      img.src = item.image;
      img.alt = name;
      body.append(img);
    }
    if (d.text == null) return;
    function control(title, action, selected) {
      const b = button(title, action);
      if (selected != null) b.ariaPressed = String(selected);
      tools.append(b);
    }
    const original = d.compare ? d.disk?.text : d.original;
    if (original !== undefined) {
      control('Unified', () => { d.split = false; render(d); }, !d.split);
      control('Side by side', () => { d.split = true; render(d); }, !!d.split);
      control('Previous', () => d.editor.move(false));
      control('Next', () => d.editor.move(true));
    } else if (/\.(md|markdown)$/i.test(name)) {
      control('Preview', () => { d.preview = true; render(d); }, !!d.preview);
      control('Source', () => { d.preview = false; render(d); }, !d.preview);
      if (d.preview) {
        body.classList.add('markdown');
        markdown(body, d.text);
        return;
      }
    }
    const wrap = d.wrap ?? !!d.split;
    control('Wrap', () => { d.wrap = !wrap; render(d); }, wrap);
    d.editor = edit(body, { ...d, original, wrap, changed: (text) => changed(d, text) });
    const next = d.editor.view;
    if (d.anchor) next.dispatch({ selection: { anchor: Math.min(d.anchor, next.state.doc.length) } });
    if (d.scroll) (area.querySelector('.cm-mergeView') || next.scrollDOM).scrollTop = d.scroll;
    if (active === pane && document.activeElement === document.body) next.focus();
  }

  let opening;
  async function open(name, ctx, keep, change, line, recovery, background = false) {
    ctx ??= null;
    const id = ++sequence;
    if (opening) cancel(opening);
    opening = id;
    const existing = find(name, ctx);
    let original;
    if (change && !['A', 'U'].includes(change.state)) original = await run('base', { ...change, id }, ctx);
    else if (change) original = '';
    if (opening !== id) return;
    if (existing) {
      opening = null;
      if (keep) existing.keep();
      if (existing.original !== original || line && existing.preview) {
        existing.preview = false;
        existing.original = original;
        existing.split = false;
        render(existing);
      }
      focus(existing.pane);
      existing.editor?.focus(line);
      return;
    }
    const item = change?.state === 'D'
      ? { file: name, text: '', reason: 'Deleted', size: 0 }
      : await run('read', { name, id }, ctx).catch((error) => {
          if (background) return null;
          if (!recovery) throw error;
          return { file: name, reason: 'File unavailable · copy recovered text before closing', size: 0 };
        });
    if (!item) {
      if (opening === id) opening = null;
      return;
    }
    if (item.text != null) await syntax(name);
    if (opening !== id) return;
    const previous = [...documents].find((one) => one.transient && key(one.context) === key(ctx));
    const d = {
      id, name, context: ctx, item, text: item.text, original, transient: !keep,
      keep() {
        d.transient = false;
        d.pane.tab.button.classList.remove('transient');
      },
      dispose() {
        d.stop?.();
        cancel(id);
        d.editor?.destroy();
        documents.delete(d);
        rememberTabs(ctx);
      },
    };
    d.pane = fileTab(d);
    documents.add(d);
    if (!background) rememberTabs(ctx);
    d.pane.tab.button.classList.toggle('transient', !keep);
    if (recovery) {
      d.text = recovery.text;
      d.dirty = true;
      if (item.hash !== recovery.hash) {
        d.disk = item;
        d.item = { ...item, hash: recovery.hash, text: undefined };
      }
      draft(d);
    }
    render(d);
    if (!background) {
      focus(d.pane);
      d.editor?.focus(line);
    }
    if (previous) remove(previous.pane);
    if (change?.state !== 'D') d.stop = watch(name, false, ctx, () => check(d));
    opening = null;
  }

  async function guard(matches = () => true) {
    const discard = [];
    for (const d of documents) {
      if (!matches(d) || !d.dirty) continue;
      const answer = await api.question('Save changes to ' + d.name + '?', ['Cancel', "Don't save", 'Save']);
      if (!answer) return false;
      if (answer === 2) {
        if (!(await save(d))) return false;
      } else discard.push(d);
    }
    for (const d of discard) await reload(d, d.disk?.text != null ? d.disk : d.item);
    return true;
  }
  const beforeAction = (ctx) => guard((d) => key(d.context) === key(ctx));
  function beforeClose(panes) {
    return guard((d) => panes.some((p) => p === d.pane || p.term && spaceOf(p) === key(d.context)));
  }
  async function restore() {
    select(current() ?? active?.context);
    if (saved.open) show(true);
    const drafts = await run('restore');
    ready = true;
    await reopen(context ?? null, drafts);
    for (const recovery of drafts) {
      const answer = await api.question('Restore unsaved changes to ' + recovery.name + '?', ['Later', 'Discard', 'Restore']);
      if (answer === 1) await api.files('draft', { ...recovery, text: undefined });
      if (answer === 2) await open(recovery.name, recovery.context, true, null, null, recovery).catch(fail);
    }
  }
  async function menu(name, ctx, end) {
    ctx ??= null;
    const entries = [];
    const add = (label, go) => entries.push({ label, go });
    const gone = deleted.get(parent(name))?.find((change) => change.file === name);
    const info = gone ? {} : await run('info', { name }, ctx);
    if (gone) {
      add('Open', () => open(name, ctx, true, gone));
      add('Copy relative path', () => api.copy(name));
    } else if (name !== '.') {
      add('Open', () => info.folder ? expand(name) : open(name, ctx, true));
      add('Copy path', () => api.copy(info.file));
      add('Copy relative path', () => api.copy(name));
      add(navigator.platform.startsWith('Mac') ? 'Reveal in Finder' : 'Reveal in Explorer', () => run('reveal', { name }, ctx));
      if (!info.folder) add('Open with the default editor', () => run('external', { name }, ctx));
      add('Mention in terminal', () => {
        const pane = [...sessionPanes()].filter((p) => !p.done && spaceOf(p) === key(ctx)).sort((a, b) => b.used - a.used)[0];
        if (!pane) throw Error('Open a terminal in this row first');
        focus(pane);
        api.input(pane.id, name);
      });
    }
    async function action(op, title) {
      const create = op === 'create' || op === 'mkdir';
      const dir = create && !info.folder ? parent(name) : name;
      const target = op === 'trash' ? '' : (await ask(title, [{ name: 'file', title: 'Name' }], title))?.file;
      if (target == null) return;
      const affected = (d) => key(ctx) === key(d.context) && (d.name === name || d.name.startsWith(name + '/'));
      if (!create && !(await guard(affected))) return;
      const done = await run(op, { name: dir, target }, ctx);
      if (op === 'rename' || op === 'trash' && done) {
        for (const d of documents) if (affected(d)) remove(d.pane);
      }
      if (create) expanded.add(dir);
      refresh();
      if (op === 'create') await open(join(dir, target), ctx, true);
    }
    if (info.writable) {
      for (const [op, title] of [['create', 'New file'], ['mkdir', 'New folder'], ['rename', 'Rename'], ['duplicate', 'Duplicate'], ['trash', 'Delete']]) {
        if (op === 'duplicate' && info.folder) continue;
        if (name !== '.' || op === 'create' || op === 'mkdir') add(title, () => action(op, title));
      }
    }
    if (end) add('Close tab', end);
    await entries[await api.menu(entries.map(({ label }) => label))]?.go();
  }

  function links(pane) {
    pane.term.registerLinkProvider({
      provideLinks(y, done) {
        const line = pane.term.buffer.active.getLine(y - 1)?.translateToString(true) || '';
        const links = [];
        for (const match of line.matchAll(/(?:^|[\s('"\[])([\p{L}\d_.@/\\-]+\.[\w-]+)(?::(\d+))?(?::\d+)?/gu)) {
          const name = match[1].replaceAll('\\', '/').replace(/^\.\//, '');
          const text = match[0].trimStart().replace(/^['"(\[]/, '');
          const x = match.index + match[0].length - text.length + 1;
          links.push({ text, range: { start: { x, y }, end: { x: x + text.length - 1, y } },
            activate(event) {
              if (!event.ctrlKey && !event.metaKey) return;
              open(name, pane.context?.cwd ? pane.context : current() ?? pane.context, false, null, Number(match[2])).catch(fail);
            },
          });
        }
        done(links);
      },
    });
  }
  api.listen((event) => {
    if (event.type === 'disk') watching.get(event.id)?.();
    if (event.type === 'file-close') guard().then(api.fileClose, (error) => { api.fileClose(false); fail(error); });
    if (event.type === 'detached') schedule();
  });
  window.addEventListener('focus', () => {
    for (const d of documents) if (d.stop) check(d);
    schedule();
  });
  window.addEventListener('keydown', (e) => {
    if (e.altKey || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]') || !$('appearance').hidden) return;
    if (e.shiftKey && e.code === 'KeyF') toggle.click();
    else if (!e.shiftKey && e.code === 'KeyP') search().catch(fail);
    else if (!e.shiftKey && e.code === 'KeyS' && active?.document) save(active.document);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  return { select, menu, links, guard, beforeClose, beforeAction, restore };
}
