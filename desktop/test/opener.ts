import { Client } from '../client/client.ts';
import { PERSON } from '../host/wire.ts';
import { open } from './helpers.ts';

/** A client in a process of its own, to be killed: opens a terminal and says its number. */
const [, , address, key, , ...args] = process.argv;
const client = new Client({ address: address!, who: PERSON, key: key! });
await client.connect();
console.log(await open(client, args));
setInterval(() => {}, 1000);
