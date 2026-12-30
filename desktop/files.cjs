const fs = require('node:fs/promises');
const { watch, constants } = require('node:fs');
const { join, relative, isAbsolute, dirname, basename, sep } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const limit = 2 * 1024 * 1024;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const slash = (name) => name.split(sep).join('/');
const reserved = /^(?:\.git|node_modules|git~1|con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i;
function local(name) {
  if (typeof name !== 'string' || !name || /^[\\/]|[:\x00-\x1f\x7f]/.test(name)) throw Error('Invalid path');
  const parts = name.split(/[\\/]/);
  if (parts.some((p) => p !== '.' && (reserved.test(p) || /[. ]$/.test(p)))) throw Error('Restricted path');
  return parts.filter((p) => p && p !== '.').join('/') || '.';
}
function inside(root, file) {
  const part = relative(root, file);
  if (isAbsolute(part) || part === '..' || part.startsWith('..' + sep)) throw Error('Outside folder');
  return local(slash(part) || '.');
}
async function resolve(root, name) {
  let file = root;
  for (const part of local(name).split('/')) {
    const next = join(file, part);
    if ((await fs.lstat(next)).isSymbolicLink()) {
      const link = await fs.readlink(next);
      if (/^[\\/]{2}/.test(link)) throw Error('Restricted link');
      inside(root, await fs.realpath(isAbsolute(link) ? link : join(file, link)));
    }
    file = await fs.realpath(next);
    inside(root, file);
  }
  return file;
}
async function writable(file, stat) {
  if (!(stat.mode & 0o222)) return false;
  return fs.access(file, constants.W_OK).then(() => true, () => false);
}
const images = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif', svg: 'svg+xml', bmp: 'bmp', avif: 'avif' };
function decode(bytes, name, size = bytes.length) {
  const kind = name.split('.').pop().toLowerCase();
  const meta = { size, kind, hash: digest(bytes) };
  if (Object.hasOwn(images, kind)) {
    if (size > limit) return { ...meta, reason: 'Image over 2 MB' };
    return { ...meta, image: 'data:image/' + images[kind] + ';base64,' + bytes.toString('base64'), reason: 'Image' };
  }
  const bom = bytes.subarray(0, 3).toString('hex');
  const encoding = bom.startsWith('fffe') ? 'utf-16le' : bom.startsWith('feff') ? 'utf-16be' : 'utf-8';
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: size > limit });
    if (/[\0-\x08\x0e-\x1f]/.test(text)) return { ...meta, reason: 'Binary file' };
  } catch {
    return { ...meta, reason: 'Binary or invalid encoding' };
  }
  const eol = text.match(/\r\n?|\n/)?.[0] || '\n';
  let reason = size > limit ? 'Over 2 MB · first part only' : '';
  const endings = /[\r\n]/.test(text.replaceAll(eol, '')) ? text.match(/\r\n?|\n/g) : undefined;
  text = text.replace(/\r\n?/g, '\n').replace(/[^\n]+/g, (line) => {
    if (line.length <= 20000) return line;
    reason = 'Long lines shortened' + (size > limit ? ' · first 2 MB' : '');
    return line.slice(0, 20000) + '…';
  });
  return { ...meta, text, encoding, bom: encoding !== 'utf-8' || bom === 'efbbbf', eol, endings, reason };
}
async function read(root, name, signal) {
  const file = await resolve(root, name);
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw Error('Expected a file');
  signal?.throwIfAborted();
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (await resolve(root, name) !== file) throw Error('Path changed');
    const size = (await handle.stat()).size;
    const bytes = Buffer.alloc(Math.min(limit, size));
    let n = 0;
    while (n < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, n, bytes.length - n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n !== bytes.length || (await handle.stat()).size !== size) throw Error('File changed during read');
    const item = decode(bytes, file, size);
    if (!item.reason && !(await writable(file, stat))) item.reason = 'No write permission';
    return { ...item, file, mode: stat.mode };
  } finally {
    await handle.close();
  }
}
function encode(item, text) {
  if (!text.isWellFormed() || /[\0-\x08\x0e-\x1f]/.test(text)) throw Error('Invalid text');
  let i = 0;
  const value = (item.bom ? '\ufeff' : '') + text.replaceAll('\n', () => item.endings?.[i++] ?? item.eol);
  const bytes = Buffer.from(value, item.encoding === 'utf-8' ? 'utf8' : 'utf16le');
  if (item.encoding === 'utf-16be') bytes.swap16();
  if (bytes.length > limit || decode(bytes, item.file).reason) throw Error('Too large or long to edit');
  return bytes;
}
async function replace(file, bytes, mode, check) {
  const temp = join(dirname(file), '.uth-' + randomUUID());
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.chmod(mode & 0o777);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (check) await check();
    await fs.rename(temp, file);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}
async function save(root, name, hash, text) {
  const item = await read(root, name);
  if (item.reason) throw Error(item.reason);
  if (item.hash !== hash) return { conflict: item };
  const bytes = encode(item, text);
  try {
    if (await resolve(root, name) !== item.file) throw Error('Path changed');
    await replace(item.file, bytes, item.mode, async () => {
      const current = await read(root, name);
      if (current.file !== item.file || current.hash !== hash || current.mode !== item.mode || current.reason)
        throw Object.assign(Error('Changed on disk'), { conflict: current });
      if (await resolve(root, name) !== item.file) throw Error('Path changed');
    });
  } catch (error) {
    if (error.conflict) return { conflict: error.conflict };
    throw error;
  }
  return { ...item, ...decode(bytes, item.file) };
}
async function indentation(root, item) {
  const sample = item.text.match(/^[ \t]+(?=\S)/gm) || [];
  let style = sample.some((s) => s.startsWith('\t')) ? 'tab' : 'space';
  let size = sample.reduce((n, s) => Math.min(n, s.length), 9);
  if (size > 8 || style === 'tab') size = 2;
  for (let dir = dirname(item.file); ; dir = dirname(dir)) {
    const name = inside(root, join(dir, '.editorconfig'));
    const config = await read(root, name).catch(() => null);
    if (config?.text) {
      let matches = false;
      for (const line of config.text.split('\n')) {
        const section = line.trim().match(/^\[(.+)\]$/);
        if (section) {
          const glob = section[1];
          matches = glob === '*' || glob === basename(item.file) ||
            (glob.startsWith('*.') && glob.slice(2).replace(/[{}]/g, '').split(',').includes(item.kind));
        } else if (matches) {
          const [key, value] = line.toLowerCase().split('=').map((s) => s.trim());
          if (key === 'indent_style' && ['tab', 'space'].includes(value)) style = value;
          if (key === 'indent_size' && /^[1-8]$/.test(value)) size = Number(value);
        }
      }
      break;
    }
    if (dir === root) break;
  }
  return { style, size };
}

async function entries(dir, signal) {
  const rows = [];
  const folder = await fs.opendir(dir, { bufferSize: 256 });
  for await (const entry of folder) {
    signal?.throwIfAborted();
    if (rows.length === 5000) return { rows, cut: true };
    try { local(entry.name); } catch { continue; }
    rows.push({ name: entry.name, folder: entry.isDirectory(), link: entry.isSymbolicLink() });
  }
  return { rows, cut: false };
}
const fields = (value) => value.split('\0').filter(Boolean);
let gitCommand;
async function git(cwd, signal, args, input) {
  gitCommand ??= (await import('./client/program.ts')).program('git');
  const command = gitCommand;
  signal?.throwIfAborted();
  return new Promise((done, reject) => {
    const child = execFile(command.file, [...command.args, '--no-optional-locks', '--no-pager',
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false',
      ...args], { cwd, windowsHide: true, timeout: 12000, signal, maxBuffer: 32 << 20,
      encoding: args[1] === 'blob' ? 'buffer' : 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } }, (error, out) => {
      if (error && !(args[0] === 'check-ignore' && error.code === 1)) reject(Error('Git ' + args[0] + ' unavailable'));
      else done(out);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
const exclude = [':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/.git/**'];
async function list(root, name, signal) {
  const dir = await resolve(root, name);
  const result = await entries(dir, signal);
  const names = result.rows.map((row) => row.name + (row.folder ? '/' : ''));
  const ignored = new Set(fields(names.length ? await git(dir, signal, ['check-ignore', '-z', '--stdin'],
    names.join('\0') + '\0').catch(() => '') : ''));
  for (const row of result.rows) row.ignored = ignored.has(row.name + (row.folder ? '/' : ''));
  return result;
}
async function repositories(root, signal) {
  const result = [];
  const probe = async (dir) => {
    const meta = await fs.lstat(join(dir, '.git')).catch(() => null);
    if (meta && !meta.isSymbolicLink()) result.push(inside(root, dir));
  };
  await probe(root);
  const { rows } = await entries(root, signal);
  const dirs = rows.filter((row) => row.folder && !row.link);
  for (let i = 0; i < dirs.length; i += 24) {
    signal.throwIfAborted();
    await Promise.all(dirs.slice(i, i + 24).map(({ name }) => probe(join(root, name))));
  }
  if (!result.length && await git(root, signal, ['rev-parse', '--is-inside-work-tree']).catch(() => '')) result.push('.');
  return result.sort();
}
async function changes(root, repo, since, signal) {
  const dir = await resolve(root, repo);
  const run = (...args) => git(dir, signal, args);
  const branch = (await run('branch', '--show-current')).trim() || 'HEAD';
  let base = 'HEAD';
  if (since) {
    const remote = (await run('for-each-ref', '--format=%(upstream:remotename)', 'refs/heads/' + branch)).trim() || 'origin';
    const ref = (await run('symbolic-ref', 'refs/remotes/' + remote + '/HEAD')).trim();
    base = (await run('merge-base', 'HEAD', ref)).trim();
  }
  const untracked = await run('ls-files', '-oz', '--exclude-standard', '--', '.', ...exclude);
  const lookup = new Map();
  const diff = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--relative', '--raw', '--numstat', '-z'];
  const filters = (await run('config', '--name-only', '--list', '-z')).split('\0')
    .filter((key) => /^filter\..+\.(clean|process|required)$/.test(key))
    .flatMap((key) => ['-c', key + (key.endsWith('.required') ? '=false' : '=')]);
  const raw = await run(...filters, 'diff', ...diff, base, '--', '.', ...exclude).catch(async (error) => {
    if (since || await run('rev-parse', '--verify', 'HEAD').catch(() => '')) throw error;
    return run(...filters, 'diff', ...diff, '--cached', '--', '.', ...exclude);
  });
  const parts = fields(raw);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.startsWith(':')) {
      const name = parts[++i];
      lookup.set(name, { name, state: part.at(-1) });
    } else {
      const [add, del, ...rest] = part.split('\t');
      const row = lookup.get(rest.join('\t'));
      if (row) Object.assign(row, { add, del });
    }
  }
  for (const name of fields(untracked)) if (!name.endsWith('/')) lookup.set(name, { name, state: 'U' });
  return { repo, branch, base, changes: [...lookup.values()] };
}
async function original(root, repo, name, base, signal) {
  const dir = await resolve(root, repo);
  if (!/^(HEAD|[0-9a-f]{40,64})$/.test(base)) throw Error('Invalid revision');
  const blob = base + ':./' + local(name);
  const size = Number(await git(dir, signal, ['cat-file', '-s', blob]));
  if (size > limit) throw Error('Base over 2 MB');
  return decode(Buffer.from(await git(dir, signal, ['cat-file', 'blob', blob])), name).text;
}

async function openEditor(file) {
  // Opening a script with its default application can execute it. Ask for the edit verb.
  if (process.platform === 'win32') {
    const library = require('koffi').load('shell32.dll');
    const edit = library.func('intptr __stdcall ShellExecuteW(uintptr, str16, str16, str16, str16, int)');
    const result = await promisify(edit.async)(0, 'edit', file, null, null, 1);
    if (result <= 32) throw Error('No default editor registered for this type');
  } else {
    await promisify(execFile)('/usr/bin/open', ['-t', file]);
  }
}
async function mutate(root, op, name, target, shell, ask) {
  const file = await resolve(root, name);
  if (op === 'reveal') return shell.showItemInFolder(file);
  if (op === 'external') return openEditor(file);
  const stat = await fs.stat(file);
  if (!(await writable(file, stat))) throw Error('Read only');
  const source = join(root, local(name));
  if (op === 'trash') {
    if (file === root || !(await ask('Move ' + name + ' to the recycle bin?', ['Cancel', 'Delete']))) return;
    if (await resolve(root, name) !== file) throw Error('Path changed');
    await shell.trashItem(source);
    return true;
  }
  if (local(target) === '.' || /[\\/]/.test(target)) throw Error('Expected one name');
  if (op === 'mkdir' || op === 'create') {
    const dest = join(file, target);
    if (!stat.isDirectory() || await resolve(root, name) !== file) throw Error('Expected folder');
    if (op === 'mkdir') await fs.mkdir(dest);
    else await fs.writeFile(dest, '', { flag: 'wx' });
    return;
  }
  const dest = join(dirname(source), target);
  inside(root, dest);
  if (file === root || await resolve(root, name) !== file) throw Error('Invalid source');
  if (op === 'duplicate') return fs.copyFile(file, dest, constants.COPYFILE_EXCL);
  if (op === 'rename') {
    if (await fs.lstat(dest).catch((e) => { if (e.code !== 'ENOENT') throw e; })) throw Error('Name in use');
    await fs.rename(source, dest);
  }
}

function workspaceFiles(project, directory, notify, shell, ask, storage) {
  project = require('node:fs').realpathSync.native(project);
  const drafts = join(directory, 'drafts', digest(project));
  const jobs = new Map(), watches = new Map();
  const stop = (id) => {
    jobs.get(id)?.abort();
    watches.get(id)?.close();
    watches.delete(id);
  };
  async function request(op, params = {}) {
    const { cwd = '.', name = '.', id, repo = '.', text, hash, context } = params;
    if (id) stop(id);
    if (op === 'cancel') return;
    const job = new AbortController();
    const { signal } = job;
    if (id) jobs.set(id, job);
    try {
      if (op === 'restore') {
        const all = [];
        for (const key of await fs.readdir(drafts).catch(() => [])) {
          if (!/^[a-f0-9]{64}$/.test(key)) continue;
          const bytes = await fs.readFile(join(drafts, key)).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (bytes) all.push(JSON.parse(storage ? (await storage.decryptStringAsync(bytes)).result : bytes.toString()));
        }
        return all;
      }
      if (op === 'draft') {
        const key = digest(JSON.stringify([cwd, name, context?.view, context?.rowId]));
        const dest = join(drafts, key);
        if (text === undefined) return fs.rm(dest, { force: true });
        await fs.mkdir(drafts, { recursive: true, mode: 0o700 });
        const data = JSON.stringify({ cwd, name, text, hash, context });
        return replace(dest, storage ? await storage.encryptStringAsync(data) : data, 0o600);
      }
      if (/^[\\/]{2}/.test(project)) throw Error('Local projects only');
      const root = await resolve(project, cwd);
      signal.throwIfAborted();
      if (op === 'watch') {
        const file = await resolve(root, name);
        const folder = params.folder ? file : dirname(file);
        signal.throwIfAborted();
        const watcher = watch(folder, (_, changed) => {
          if (params.folder || !changed || changed === basename(file)) notify({ type: 'disk', id });
        });
        watcher.on('error', () => stop(id));
        watches.set(id, watcher);
        return;
      }
      if (op === 'list') return await list(root, name, signal);
      if (op === 'repos') return await repositories(root, signal);
      if (op === 'changes') return await changes(root, repo, params.since, signal);
      if (op === 'base') return await original(root, repo, name, params.base, signal);
      if (op === 'quick') {
        const dir = await resolve(root, repo);
        return fields(await git(dir, signal, ['ls-files', '-coz', '--exclude-standard', '--', '.', ...exclude]))
          .filter((value) => !value.endsWith('/'));
      }
      if (op === 'count') {
        const item = await read(root, name, signal);
        return item.text ? item.text.split('\n').length - Number(item.text.endsWith('\n')) : 0;
      }
      if (op === 'read') {
        const item = await read(root, name, signal);
        if (item.text !== undefined) item.indent = await indentation(root, item);
        return item;
      }
      if (op === 'save') return save(root, name, hash, text);
      if (op === 'info') {
        const file = await resolve(root, name);
        const stat = await fs.stat(file);
        return { file, folder: stat.isDirectory(), writable: await writable(file, stat) };
      }
      return mutate(root, op, name, params.target, shell, ask);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (id && jobs.get(id) === job) jobs.delete(id);
    }
  }
  return {
    request,
    close() {
      for (const id of [...jobs.keys(), ...watches.keys()]) stop(id);
    },
  };
}
module.exports = { workspaceFiles };
