// node package.cjs OUTPUT CLI, on the target OS.
const { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, chmodSync, symlinkSync, writeFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');

const [output, cli] = process.argv.slice(2);
const mac = process.platform === 'darwin';
if ((!mac && process.platform !== 'win32') || !output || !cli || existsSync(output)) {
  console.error('Usage: node package.cjs OUTPUT CLI, where OUTPUT does not exist yet');
  process.exit(1);
}
const root = resolve(output);
const cpu = mac ? execFileSync('lipo', ['-archs', resolve(cli)], { encoding: 'utf8' }).trim() : process.arch;
const arch = cpu === 'x86_64' ? 'x64' : cpu;
if (!['arm64', 'x64'].includes(arch)) throw Error('Expected a single arm64 or x64 target');
const dist = join(__dirname, 'node_modules', 'electron', 'dist');
const desktop = join(root, mac ? 'UTH Workspace.app' : 'uth-desktop');
const resources = mac ? join(desktop, 'Contents', 'Resources') : join(desktop, 'resources');
const app = join(resources, 'app');
if (mac) {
  mkdirSync(root, { recursive: true });
  execFileSync('ditto', [join(dist, 'Electron.app'), desktop]);
  for (const name of ['LICENSE', 'LICENSES.chromium.html']) cpSync(join(dist, name), join(resources, name));
} else {
  cpSync(dist, desktop, { recursive: true });
  for (const name of readdirSync(join(desktop, 'locales')))
    if (name !== 'en-US.pak') rmSync(join(desktop, 'locales', name));
  // The browser keeps sign-ins. This has Electron encrypt them for the Windows account.
  const program = readFileSync(join(desktop, 'electron.exe'));
  const mark = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
  const at = program.indexOf(mark) + mark.length;
  // After the mark: a version, how many switches there are, then one digit each. The second is for cookies.
  if (at < mark.length || program[at] !== 1 || program[at + 1] < 2 || program[at + 3] !== 0x30) throw Error('Unknown Electron switches');
  program[at + 3] = 0x31;
  writeFileSync(join(desktop, 'uth-workspace.exe'), program);
  rmSync(join(desktop, 'electron.exe'));
}
rmSync(join(resources, 'default_app.asar'));
mkdirSync(app);
const { metafile } = require('esbuild').buildSync({
  absWorkingDir: __dirname, entryPoints: ['editor.js'], outfile: 'editor.bundle.js', bundle: true, format: 'esm', minify: true, metafile: true,
});
const bundled = new Set(Object.keys(metafile.inputs).map((file) => file.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean));
writeFileSync(join(app, 'editor-LICENSES.txt'), [...bundled].sort().map((name) => {
  const dir = join(__dirname, 'node_modules', name);
  return name + '\n\n' + readFileSync(join(dir, readdirSync(dir).find((file) => /^licen[cs]e/i.test(file))), 'utf8');
}).join('\n\n'));
const own = ['index.html', 'style.css', 'package.json', 'package-lock.json', ...(mac ? ['host/screen.js', 'client/program.ts'] : ['client', 'host'])];
const scripts = ['entry.cjs', 'main.cjs', 'browser.cjs', 'preload.cjs', 'panes.js', 'renderer.js', 'term.js', 'views.js', 'overview.js', 'ask.js'];
for (const name of [...own, ...scripts, 'files.cjs', 'files.js', 'editor.bundle.js'])
  cpSync(join(__dirname, name), join(app, name), { recursive: true });
const foreign = new RegExp(
  `node-pty[\\\\/](?!package\\.json$|LICENSE$|lib$|lib[\\\\/]|prebuilds$|prebuilds[\\\\/]${process.platform}-${arch}(?:$|[\\\\/]))|\\.(pdb|map)$`,
);
for (const name of mac ? ['@xterm', 'node-pty'] : ['@koromix', '@xterm', 'koffi', 'node-pty'])
  cpSync(join(__dirname, 'node_modules', name), join(app, 'node_modules', name), {
    recursive: true,
    filter: (from) => !foreign.test(relative(__dirname, from)),
  });
if (mac) {
  const contents = join(desktop, 'Contents');
  const bin = join(contents, 'MacOS');
  const plist = join(contents, 'Info.plist');
  const version = execFileSync(resolve(cli), ['--version'], { encoding: 'utf8' }).trim().split(/\s+/)[1];
  renameSync(join(bin, 'Electron'), join(bin, 'uth-desktop'));
  cpSync(resolve(cli), join(bin, 'uth'));
  symlinkSync(relative(root, join(bin, 'uth')), join(root, 'uth'));
  const properties = {
    CFBundleIdentifier: 'com.efekurucay.usethatharness.workspace',
    CFBundleExecutable: 'uth-desktop',
    CFBundleDisplayName: 'UTH Workspace',
    CFBundleName: 'UTH Workspace',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  };
  for (const [key, value] of Object.entries(properties))
    execFileSync('plutil', ['-replace', key, '-string', value, plist]);
  execFileSync('plutil', ['-remove', 'ElectronAsarIntegrity', plist]);
  const pty = join(app, 'node_modules/node-pty/prebuilds', 'darwin-' + arch);
  for (const file of [join(bin, 'uth-desktop'), join(pty, 'spawn-helper'), join(pty, 'pty.node')])
    execFileSync('lipo', [file, '-verify_arch', cpu]);
  chmodSync(join(pty, 'spawn-helper'), 0o755);
  const sign = (file) => execFileSync('codesign', ['--force', '--sign', '-', file]);
  for (const file of [join(bin, 'uth'), join(pty, 'spawn-helper'), join(pty, 'pty.node')]) sign(file);
  const frameworks = join(contents, 'Frameworks');
  // Intel distributions can ship unsigned nested binaries. Sign from the inside out.
  const electron = join(frameworks, 'Electron Framework.framework', 'Versions', 'Current');
  for (const folder of ['Libraries', 'Helpers']) {
    for (const name of readdirSync(join(electron, folder)))
      if (folder === 'Helpers' || name.endsWith('.dylib')) sign(join(electron, folder, name));
  }
  sign(join(frameworks, 'Squirrel.framework', 'Resources', 'ShipIt'));
  for (const name of readdirSync(frameworks)) {
    if (name.endsWith('.framework') || name.endsWith('.app')) sign(join(frameworks, name));
  }
  sign(desktop);
  execFileSync('codesign', ['--verify', '--deep', '--strict', desktop]);
} else {
  // Runs the terminal host, so that no installed Node.js is needed.
  cpSync(process.execPath, join(resources, 'node.exe'), { preserveTimestamps: true });
  cpSync(resolve(cli), join(root, 'uth.exe'));
}
