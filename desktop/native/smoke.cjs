const { spawn, execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('node:http');
const { createInterface } = require('node:readline');
const root = mkdtempSync(join(tmpdir(), 'uth-native-'));
let probes = 0;
const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.statusCode = ++probes === 1 ? 503 : 200;
    return res.end('Preview ready');
  }
  if (req.url === '/isolated') isolated = true;
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(
    '<p>Preview ready</p><script>if(typeof window.workspace==="undefined" && typeof window.ipc==="undefined") fetch("/isolated")</script>',
  );
});
let layoutSeen = false;
let isolated = false,
  ok = false;
function processes() {
  if (process.platform !== 'darwin') return [];
  return execFileSync('ps', ['-axo', 'pid=,rss=,comm='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter(
      (r) =>
        /com\.apple\.WebKit\.(WebContent|GPU|Networking)$/.test(r.at(-1)) || r.at(-1).endsWith('/uth-native'),
    );
}
server.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  mkdirSync(join(root, 'app folder'), { recursive: true });
  writeFileSync(join(root, 'app folder', 'fixture.cjs'), require('../fixture.cjs')(url));
  writeFileSync(
    join(root, 'uth.workspace.json'),
    JSON.stringify({
      $panels: [{ title: 'Development', actions: ['watch'] }],
      $layouts: require('../fixture.cjs').layouts,
      watch: {
        cwd: 'app folder',
        ready: { url: url + 'health', contains: 'Preview ready' },
        description: 'PTY test',
        argv: ['node', 'fixture.cjs'],
      },
    }),
  );
  const preset = process.env.UTH_TEST_LAYOUT === '1';
  const home = join(root, 'home');
  function launch(saved) {
    ok = false;
    const baseline = new Set(processes().map((r) => r[0]));
    const proc = spawn(
      resolve(__dirname, 'target/release/uth-native' + (process.platform === 'win32' ? '.exe' : '')),
      saved ? ['', '', saved] : [url, preset ? 'dev' : ''],
      {
        cwd: root,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, UTH_NATIVE_SMOKE: '1', UTH_HOME: home, SHELL: '/bin/sh' },
      },
    );
    const timeout = setTimeout(() => proc.kill(), 22000);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      console.log(line);
      if (!line.startsWith('[')) return;
      const [event, value] = JSON.parse(line);
      if (['timing', 'closed', 'split'].includes(event)) {
        const items = processes().filter((r) => !baseline.has(r[0]));
        console.log(
          'RSS MiB',
          Math.round(items.reduce((n, r) => n + Number(r[1]), 0) / 1024),
          items.map((r) => r.at(-1).split('/').pop()),
        );
      }
      if (event === 'layout') layoutSeen = true;
      if (event === 'done') ok = value;
    });
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0 && ok && preset && !saved && layoutSeen) {
        const plan = execFileSync(
          process.env.UTH_WORKSPACE_CLI || 'uth',
          ['--json', 'workspace', 'snapshot'],
          {
            cwd: root,
            env: { ...process.env, UTH_HOME: home },
            encoding: 'utf8',
          },
        );
        return launch(plan);
      }
      server.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 4 });
      console.log({ code, isolated, ok });
      process.exitCode =
        code === 0 && probes === 3 && isolated && ok && layoutSeen === preset && !!saved === preset ? 0 : 1;
    });
  }
  launch();
});
