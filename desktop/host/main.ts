import { appendFileSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import path from 'node:path';

import { endsWithAJob } from './conpty.ts';
import { Host, keepGoing } from './server.ts';

/** The exit code of a host that would not live on its own. */
const WOULD_END = 3;

/** The process of a host: `main.ts <folder of its version> <ms without terminals and clients until it ends>`. */
const [, , folder, idle] = process.argv;
const log = path.join(folder!, 'host.log');
/** What was said by a program in a terminal is never in here. */
function note(what: string): void {
  if ((statSync(log, { throwIfNoEntry: false })?.size ?? 0) > 1_000_000) rmSync(log);
  appendFileSync(log, `${new Date().toISOString()} ${process.pid} ${what}\n`);
}

if (process.platform === 'win32' && endsWithAJob()) process.exit(WOULD_END);

const connection = path.join(folder!, 'connection.json');
const { address, key } = JSON.parse(readFileSync(connection, 'utf8')) as { address: string; key: string };
const host = new Host({
  address, key,
  idle: {
    after: Number(idle),
    then: () => {
      note('ends: nobody needs it');
      host.close();
      process.exit();
    },
  },
});
try {
  await host.listen();
} catch (error) {
  // Another start was first, and its host serves this one's client too.
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') process.exit();
  note(`could not start: ${String(error)}`);
  process.exit(1);
}
keepGoing((error) => note(`went on after: ${error instanceof Error ? error.stack : String(error)}`));
// When it was last used, for who removes versions that are not.
utimesSync(connection, new Date(), new Date());
note('started');
