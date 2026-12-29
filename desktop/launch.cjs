#!/usr/bin/env node
const [root, session, url, layout, saved] = process.argv.slice(2);
if (
  !require('node:path').isAbsolute(root) ||
  (session && !/^[a-z][a-z0-9-]{0,63}$/.test(session)) ||
  (layout && !/^[a-z][a-z0-9-]{0,63}$/.test(layout)) ||
  (url && !/^https?:\/\//i.test(url))
) {
  console.error('Expected an absolute workspace directory, session name and optional web address.');
  process.exit(1);
}
const child = require('node:child_process').spawn(
  require('electron'),
  [__dirname, root, session || '', url || '', layout || '', saved || ''],
  {
    detached: true,
    stdio: 'ignore',
  },
);
child.unref();
