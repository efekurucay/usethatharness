import { Client } from '../client/client.ts';
import { launch } from '../client/launch.ts';
import { open } from './helpers.ts';

/** Starts a host from a process of its own, and opens a program in it when one is given. */
const [, , root, idle, what, ...args] = process.argv;
const where = await launch({ root: root!, idle: Number(idle) });
const client = new Client(where);
await client.connect();
process.send!({ ...where, ...(what === 'open' ? { id: await open(client, args) } : {}) });
