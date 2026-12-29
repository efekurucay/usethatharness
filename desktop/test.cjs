const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Windows keeps Chromium profile files locked until Electron exits.
const root = mkdtempSync(join(tmpdir(), 'uth-demo-'));
try {
  for (const mode of process.env.UTH_TEST_LAYOUT === '1' ? ['layout', 'restore'] : ['plain']) {
    const result = spawnSync(require('electron'), [join(__dirname, 'smoke.cjs'), root], {
      env: { ...process.env, UTH_TEST_MODE: mode },
      stdio: 'inherit',
      timeout: 90000,
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    if (process.exitCode) break;
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
