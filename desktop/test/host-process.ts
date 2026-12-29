import { Host, keepGoing } from '../host/server.ts';

/** A host in a process of its own, for tests that measure or kill it. */
const [, , address, key] = process.argv;
keepGoing((error) => process.send!({ failed: String(error) }));
await new Host({ address: address!, key: key! }).listen();
process.on('message', (what) => {
  if (what === 'fail') throw new Error('a mistake over one terminal');
  if (what === 'collect') for (let i = 0; i < 2; i++) globalThis.gc!();
  const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
  process.send!({ rss: rss / 1e6, held: (heapUsed + arrayBuffers) / 1e6 });
});
process.on('disconnect', () => process.exit());
process.send!('up');
