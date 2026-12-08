import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, differences } from '../src/decide.js';

const DAY = 86400;
const app = { name: 'a', instances: 3, compose: [{ cpu: 1, ports: [31000] }] };
const CLEAR = { local: false, published: false };

test('registers a specification no app of its name is published under', () => {
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local: app,
      published: null,
      contentUnchanged: false,
      secondsLeft: null,
      renewDays: 7,
    }),
    {
      kind: 'register',
    },
  );
});

test('updates an app whose published specification differs, naming every difference', () => {
  const local = { ...app, instances: 5, compose: [{ cpu: 2, ports: [31000] }] };
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local,
      published: app,
      contentUnchanged: false,
      secondsLeft: 30 * DAY,
      renewDays: 7,
    }),
    {
      kind: 'update',
      changes: ['instances', 'compose[0].cpu'],
      daysLeft: 30,
      renews: false,
    },
  );
});

test('an update made with fewer days left than asked renews the app in the same message', () => {
  const local = { ...app, instances: 5 };
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local,
      published: app,
      contentUnchanged: false,
      secondsLeft: 6 * DAY,
      renewDays: 7,
    }),
    { kind: 'update', changes: ['instances'], daysLeft: 6, renews: true },
  );
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local,
      published: app,
      contentUnchanged: false,
      secondsLeft: 7 * DAY,
      renewDays: 7,
    }),
    { kind: 'update', changes: ['instances'], daysLeft: 7, renews: false },
  );
});

test('updates an app sealed one way and asked for the other, naming it first', () => {
  for (const sealed of [
    { local: true, published: false },
    { local: false, published: true },
  ]) {
    assert.deepEqual(
      decide({
        sealed,
        local: app,
        published: app,
        contentUnchanged: true,
        secondsLeft: 30 * DAY,
        renewDays: 7,
      }),
      { kind: 'update', changes: ['private'], daysLeft: 30, renews: false },
    );
  }
  assert.deepEqual(
    decide({
      sealed: { local: true, published: true },
      local: app,
      published: app,
      contentUnchanged: true,
      secondsLeft: 30 * DAY,
      renewDays: 7,
    }),
    { kind: 'unchanged', daysLeft: 30 },
  );
});

test('renews an unchanged app with fewer days left than asked, and leaves one with more alone', () => {
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local: app,
      published: app,
      contentUnchanged: true,
      secondsLeft: 6 * DAY + 100,
      renewDays: 7,
    }),
    {
      kind: 'renew',
      daysLeft: 6,
    },
  );
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local: app,
      published: app,
      contentUnchanged: true,
      secondsLeft: 7 * DAY,
      renewDays: 7,
    }),
    {
      kind: 'unchanged',
      daysLeft: 7,
    },
  );
});

test('renews an unchanged app whose term has ended', () => {
  assert.equal(
    decide({
      sealed: CLEAR,
      local: app,
      published: app,
      contentUnchanged: true,
      secondsLeft: 0,
      renewDays: 7,
    }).kind,
    'renew',
  );
});

test('a renew-days of 0 never renews', () => {
  assert.equal(
    decide({
      sealed: CLEAR,
      local: app,
      published: app,
      contentUnchanged: true,
      secondsLeft: 0,
      renewDays: 0,
    }).kind,
    'unchanged',
  );
});

test('a term that differs and nothing else is no change: the renewal changes it', () => {
  const local = { ...app, expire: 88000 };
  const published = { ...app, expire: 43000 };
  assert.deepEqual(
    decide({
      sealed: CLEAR,
      local,
      published,
      contentUnchanged: true,
      secondsLeft: 30 * DAY,
      renewDays: 7,
    }),
    { kind: 'unchanged', daysLeft: 30 },
  );
});

test('differences names an added, a removed and a resized field', () => {
  assert.deepEqual(differences({ a: 1, b: [1, 2] }, { b: [1], c: 3 }), ['a', 'b', 'c']);
  assert.deepEqual(differences({ a: { b: 1 } }, { a: { b: 1 } }), []);
  assert.deepEqual(differences(1, 2), ['(document)']);
});
