import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const isFile = (file: string): boolean => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
/** What the .cmd that npm writes for a program starts: "%dp0%\node_modules\…\cli.js" %* */
const BEHIND = /"%(?:~dp0|dp0%)\\([^"%]+\.(?:[cm]?js|exe))"\s+%\*/i;

/**
 * What to start for a name typed by a person, such as "codex". A host starts programs only, by their full
 * path: a .cmd would be read by cmd.exe, which takes the text of an argument for commands. So for one
 * written by npm, this is what it stands for.
 */
export function program(name: string, env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  const windows = process.platform === 'win32';
  const search = Object.entries(env).find(([key]) => (windows ? key.toUpperCase() : key) === 'PATH')?.[1] ?? '';
  const folders = path.isAbsolute(name) ? [''] : search.split(path.delimiter).filter((folder) => path.isAbsolute(folder));
  for (const folder of folders) {
    const file = path.join(folder, name);
    if (!windows) {
      if (isFile(file)) return { file, args: [] };
      continue;
    }
    for (const one of [file, `${file}.exe`]) if (/\.exe$/i.test(one) && isFile(one)) return { file: one, args: [] };
    const shim = /\.cmd$/i.test(file) ? file : `${file}.cmd`;
    if (!isFile(shim)) continue;
    const behind = BEHIND.exec(readFileSync(shim, 'utf8'))?.[1];
    if (!behind) throw new Error(`${shim} is a command file, which cannot be started safely`);
    const target = path.join(path.dirname(shim), behind);
    if (/\.exe$/i.test(target)) return { file: target, args: [] };
    const node = path.join(path.dirname(shim), 'node.exe');
    return { file: isFile(node) ? node : program('node', env).file, args: [target] };
  }
  throw new Error(`There is no program ${name}`);
}
