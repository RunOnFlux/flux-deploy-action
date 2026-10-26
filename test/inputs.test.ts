import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readInputs } from '../src/inputs.js';

const reader =
  (values: Record<string, string>) =>
  (name: string): string =>
    values[name] ?? '';
const KEYS = { 'owner-key': 'owner-wif', 'payment-key': 'payer-wif' };

test('plans by default, renews a week before the term ends, and waits for nothing', () => {
  const inputs = readInputs(reader(KEYS));
  assert.equal(inputs.mode, 'plan');
  assert.equal(inputs.spec, 'spec.json');
  assert.equal(inputs.renewDays, 7);
  assert.equal(inputs.waitMinutes, 0);
  assert.equal(inputs.private, false);
  assert.equal(inputs.maxFlux, null);
  assert.equal(inputs.chain, 'main');
});

test('refuses to deploy without a cap on what a deployment may cost', () => {
  assert.throws(() => readInputs(reader({ ...KEYS, mode: 'deploy' })), /max-flux is required/);
  assert.equal(readInputs(reader({ ...KEYS, mode: 'deploy', 'max-flux': '25' })).maxFlux, 25);
});

test('refuses a cap that is not a positive number of FLUX', () => {
  for (const bad of ['0', '-1', 'ten', 'Infinity']) {
    assert.throws(() => readInputs(reader({ ...KEYS, 'max-flux': bad })), /max-flux/, bad);
  }
});

test('requires both keys', () => {
  assert.throws(() => readInputs(reader({ 'payment-key': 'p' })), /owner-key is required/);
  assert.throws(() => readInputs(reader({ 'owner-key': 'o' })), /payment-key is required/);
});

test('refuses a mode, a flag or a count it cannot read', () => {
  assert.throws(
    () => readInputs(reader({ ...KEYS, mode: 'apply' })),
    /mode must be plan or deploy/,
  );
  assert.throws(
    () => readInputs(reader({ ...KEYS, private: 'yes' })),
    /private must be true or false/,
  );
  assert.throws(() => readInputs(reader({ ...KEYS, 'renew-days': '1.5' })), /renew-days/);
  assert.throws(() => readInputs(reader({ ...KEYS, 'wait-minutes': '-2' })), /wait-minutes/);
});

test('splits the explorers it is given', () => {
  const inputs = readInputs(reader({ ...KEYS, 'explorer-urls': 'https://a, https://b,' }));
  assert.deepEqual(inputs.explorerUrls, ['https://a', 'https://b']);
});
