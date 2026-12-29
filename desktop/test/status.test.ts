import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Reports } from '../host/status.ts';

const base64 = (text: string): string => Buffer.from(text).toString('base64');

test('a report is read as the protocol says, and one that breaks it changes nothing', () => {
  const reports = new Reports();
  assert.deepEqual(reports.status, { state: 'unknown' });
  assert.ok(reports.apply(`state=blocked:app=claude-code:kind=permission:msg=${base64('İzin ver?')}:new=1:novalue:=x`));
  const blocked = { state: 'blocked', kind: 'permission', app: 'claude-code', message: 'İzin ver?' };
  assert.deepEqual(reports.status, blocked);
  for (const bad of [
    '', 'app=x', 'state=sleeping', 'state=done:id=a//b', `state=done:id=${'a/'.repeat(8)}a`, 'state=done:msg=ab-d', `state=done:msg=${base64('a\nb')}`, `state=done:msg=${base64('\x1b[31m')}`,
    `state=done:msg=${base64('\u009b')}`, 'state=done:msg=/w==', `state=done:msg=${base64('a'.repeat(2100))}`, `state=done:title=${base64('a'.repeat(200))}`, `state=done:x=${'a'.repeat(5000)}`,
  ]) {
    assert.equal(reports.apply(bad), false, bad.slice(0, 60));
    assert.deepEqual(reports.status, blocked);
  }
  // Complete each time: what a report does not say is not kept from the one before.
  reports.apply('state=working:progress=40:kind=permission');
  assert.deepEqual(reports.status, { state: 'working', progress: 40 });
  reports.apply('state=done:progress=40');
  assert.deepEqual(reports.status, { state: 'done' });
  reports.apply('state=working:progress=101');
  assert.deepEqual(reports.status, { state: 'working' });
});

test('of several, the one that needs a person is told', () => {
  const reports = new Reports();
  reports.apply('state=working:app=deploy');
  reports.apply('state=blocked:kind=permission:id=eu/west');
  reports.apply('state=done:id=us');
  assert.deepEqual(reports.status, { state: 'blocked', kind: 'permission', app: 'deploy' });
  reports.apply('state=clear:id=eu');
  assert.equal(reports.status.state, 'working');
  for (let i = 0; i < 1000; i++) reports.apply(`state=idle:id=n${i}`);
  assert.equal(reports.status.state, 'idle');
  reports.apply('state=clear');
  assert.deepEqual(reports.status, { state: 'unknown' });
});

test('what is over is not said to go on, and what finished waits to be seen', () => {
  const reports = new Reports();
  reports.apply('state=blocked');
  assert.ok(reports.prompt());
  assert.equal(reports.status.state, 'unknown');
  reports.apply('state=done');
  assert.equal(reports.ended(), false);
  assert.equal(reports.status.state, 'done');
  assert.ok(reports.seen());
  assert.equal(reports.status.state, 'idle');
  assert.equal(reports.seen(), false);
});
