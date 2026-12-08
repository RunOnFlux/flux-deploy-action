import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chain, ValidationPurpose } from '@runonflux/flux-spec';
import { deserializeSpec, versionClassFor } from '@runonflux/flux-spec-backend';
import {
  MAINNET_ENDPOINTS,
  generateIdentity,
  ownerSignerFromWif,
  paymentSignerFromWif,
} from '@runonflux/flux-apps-sdk';
import type { SpecDocument } from '@runonflux/flux-spec';
import type { PublishedSpec } from '@runonflux/flux-apps-sdk';
import { run, type Cloud, type Core } from '../src/main.js';

const OWNER = generateIdentity();
const PAYER = generateIdentity();
const HEIGHT = 2_900_000;
const MONTH_BLOCKS = 88_000;
const DAY_BLOCKS = 2_880;

function v8App(over: Record<string, unknown> = {}): SpecDocument {
  return {
    version: 8,
    name: 'demo',
    description: 'demo on Flux',
    owner: OWNER.zelid,
    compose: [
      {
        name: 'web',
        description: 'web of demo',
        repotag: 'nginx:1',
        ports: [37637],
        domains: [''],
        environmentParameters: [],
        commands: [],
        containerPorts: [80],
        containerData: '/data',
        cpu: 1,
        ram: 1000,
        hdd: 5,
        repoauth: '',
      },
    ],
    instances: 3,
    contacts: [],
    geolocation: [],
    expire: MONTH_BLOCKS,
    nodes: [],
    staticip: false,
    enterprise: '',
    ...over,
  } as SpecDocument;
}

function v9App(over: Record<string, unknown> = {}): SpecDocument {
  return {
    version: 9,
    name: 'demo9',
    description: 'demo on Flux',
    owner: OWNER.zelid,
    instances: 3,
    ttl: 2_592_000,
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
        ports: { http: { containerPort: 80, hostPort: 31000 } },
        rootFsGb: 2,
      },
    },
    contacts: { email: ['ops@example.com'], storageRef: null },
    ...over,
  } as unknown as SpecDocument;
}

/** The options a run planned its one deployment with. */
const planOptions = (calls: Record<string, unknown[][]>) =>
  calls.plan![0]![3] as { private?: boolean; extend?: boolean };

const published = (over: Record<string, unknown> = {}): PublishedSpec =>
  ({ ...v8App(over), hash: 'a'.repeat(64), height: HEIGHT }) as PublishedSpec;

const MAINNET = Chain.named('main');

/** `doc` as its private app is published: its components and contacts sealed in `enterprise`. */
async function publishedSealed(doc: SpecDocument): Promise<PublishedSpec> {
  return {
    ...doc,
    compose: [],
    contacts: [],
    enterprise: Buffer.from('sealed').toString('base64'),
    hash: 'a'.repeat(64),
    height: HEIGHT,
  } as PublishedSpec;
}

/** The GitHub Actions toolkit, recording what a run reports. */
function fakeCore(inputs: Record<string, string>) {
  const outputs: Record<string, string> = {};
  const secrets: string[] = [];
  const warnings: string[] = [];
  const failed: string[] = [];
  const written: string[] = [];
  const summary: Core['summary'] = {
    addHeading: (text) => (written.push(text), summary),
    addTable: (rows) => (written.push(JSON.stringify(rows)), summary),
    addList: (items) => (written.push(items.join('\n')), summary),
    addRaw: (text) => (written.push(text), summary),
    write: async () => undefined,
  };
  const core: Core = {
    getInput: (name) => inputs[name] ?? '',
    setSecret: (s) => secrets.push(s),
    setOutput: (name, value) => (outputs[name] = value),
    info: () => {},
    warning: (m) => warnings.push(m),
    setFailed: (m) => failed.push(m),
    summary,
  };
  return { core, outputs, secrets, warnings, failed, written };
}

/** flux-apps-sdk, answering from the state a test sets and recording what it is asked. */
function fakeCloud({
  current = null as PublishedSpec | null,
  /** What the owner reads back of `current`: `current` itself unless it is sealed. */
  opened = null as SpecDocument | null,
  tipHeight = HEIGHT + DAY_BLOCKS,
  requiredFlux = 10,
  funded = true,
} = {}) {
  const calls: Record<string, unknown[][]> = {
    plan: [],
    execute: [],
    waitForApp: [],
    openPublishedSpec: [],
  };
  const cloud: Cloud = {
    MAINNET_ENDPOINTS,
    api: (() => ({})) as unknown as Cloud['api'],
    publishedSpec: (async () => current) as Cloud['publishedSpec'],
    openPublishedSpec: (async (...args: unknown[]) => {
      calls.openPublishedSpec!.push(args);
      const sealed = typeof current?.enterprise === 'string' && current.enterprise !== '';
      if (!sealed || opened === null) return deserializeSpec(current!, { chain: MAINNET });
      // A private app reads back as its owner's OpenedSpec, as flux-apps-sdk opens it.
      return versionClassFor(opened.version)!.fromPrivateSubmission(opened, {
        purpose: ValidationPurpose.INSPECTION,
        chain: MAINNET,
        height: HEIGHT,
      });
    }) as unknown as Cloud['openPublishedSpec'],
    chainTip: (async () => ({ height: tipHeight, time: 1_790_000_000 })) as Cloud['chainTip'],
    plan: (async (...args: unknown[]) => {
      calls.plan!.push(args);
      return {
        quote: { flux: requiredFlux - 1, usd: 4.99 },
        requiredFlux,
        payer: PAYER.fluxAddress,
        balanceFlux: 100,
        funded,
        warnings: [],
      };
    }) as unknown as Cloud['plan'],
    execute: (async (...args: unknown[]) => {
      calls.execute!.push(args);
      return { txid: 't'.repeat(64), messageHash: 'm'.repeat(64), paidFlux: requiredFlux - 1 };
    }) as unknown as Cloud['execute'],
    waitForApp: (async (...args: unknown[]) => {
      calls.waitForApp!.push(args);
      return { done: true, instances: [{}, {}, {}], wantedInstances: 3, accepted: {} };
    }) as unknown as Cloud['waitForApp'],
    ownerSignerFromWif,
    paymentSignerFromWif,
  };
  return { cloud, calls };
}

const KEYS = { 'owner-key': OWNER.wif, 'payment-key': PAYER.wif };
const read = (doc: SpecDocument) => async () => JSON.stringify(doc);

test('masks both keys before anything else', async () => {
  const { core, secrets } = fakeCore(KEYS);
  await run({ core, cloud: fakeCloud().cloud, read: read(v8App()) });
  assert.deepEqual(secrets, [OWNER.wif, PAYER.wif]);
});

test('leaves an unchanged app with enough of its term alone: nothing is planned or paid', async () => {
  const { core, outputs, failed } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '50' });
  const { cloud, calls } = fakeCloud({ current: published() });
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'none');
  assert.equal(calls.plan!.length, 0);
  assert.equal(calls.execute!.length, 0);
});

test('leaves an app alone whose published term alone differs, as an update that kept it publishes', async () => {
  const { core, outputs, failed } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '50' });
  const { cloud, calls } = fakeCloud({ current: published({ expire: MONTH_BLOCKS - 20_000 }) });
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'none');
  assert.equal(calls.plan!.length, 0);
});

test('renews an unchanged app near the end of its term by submitting it again', async () => {
  const { core, outputs, failed } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '50' });
  // Five days of the month left.
  const { cloud, calls } = fakeCloud({
    current: published(),
    tipHeight: HEIGHT + MONTH_BLOCKS - 5 * DAY_BLOCKS,
  });
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'renew');
  assert.equal((calls.plan![0]![2] as SpecDocument).name, 'demo');
  assert.equal(planOptions(calls).extend, true, 'a renewal buys a new term');
  assert.equal(calls.execute!.length, 1);
  assert.equal(outputs.txid, 't'.repeat(64));
  assert.equal(outputs['message-hash'], 'm'.repeat(64));
});

test('updates a changed app, naming what changed, and in plan mode pays nothing', async () => {
  const { core, outputs, failed, written } = fakeCore(KEYS);
  const { cloud, calls } = fakeCloud({ current: published() });
  await run({ core, cloud, read: read(v8App({ instances: 5 })) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'update');
  assert.ok(
    written.some((line) => line.includes('instances')),
    'the summary names the change',
  );
  assert.equal(calls.plan!.length, 1);
  assert.equal(planOptions(calls).extend, false, 'with enough of its term left it is not renewed');
  assert.equal(calls.execute!.length, 0);
});

test('updates a changed app near the end of its term and renews it in the same message', async () => {
  const { core, outputs, failed, written } = fakeCore(KEYS);
  const { cloud, calls } = fakeCloud({
    current: published(),
    tipHeight: HEIGHT + MONTH_BLOCKS - 5 * DAY_BLOCKS,
  });
  await run({ core, cloud, read: read(v8App({ instances: 5 })) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'update');
  assert.equal(planOptions(calls).extend, true);
  assert.ok(written.some((line) => line.startsWith('Update and renew')));
});

test('updates and renews a v9 app near the end of its term', async () => {
  const { core, outputs, failed } = fakeCore(KEYS);
  const fiveDaysLeft = 1_790_000_000 - (2_592_000 - 5 * 86_400);
  const { cloud, calls } = fakeCloud({
    current: {
      ...v9App(),
      hash: 'a'.repeat(64),
      height: HEIGHT,
      registeredAt: fiveDaysLeft,
    } as PublishedSpec,
  });
  await run({ core, cloud, read: read(v9App({ instances: 5 })) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'update');
  assert.equal(planOptions(calls).extend, true);
});

test('judges a private specification by the private rules, which allow what may only travel sealed', async () => {
  const { core, outputs, failed } = fakeCore({ ...KEYS, private: 'true' });
  const withRegistryLogin = v9App();
  (
    withRegistryLogin as unknown as { components: { web: Record<string, unknown> } }
  ).components.web.imageAuth = 'registryuser:hunter2';
  const { cloud, calls } = fakeCloud();
  await run({ core, cloud, read: read(withRegistryLogin) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'register');
  assert.equal(planOptions(calls).private, true);
});

test('registers a new app', async () => {
  const { core, outputs } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '50' });
  const { cloud, calls } = fakeCloud();
  await run({ core, cloud, read: read(v8App()) });
  assert.equal(outputs.action, 'register');
  assert.equal(calls.execute!.length, 1);
  assert.deepEqual(calls.execute![0]![4], { maxFlux: 50 }, 'execute holds the price to max-flux');
});

test('pays on labnet from the payment key’s labnet address', async () => {
  const { core, failed } = fakeCore({
    ...KEYS,
    mode: 'deploy',
    'max-flux': '50',
    chain: 'labnet',
    'api-url': 'http://lab.example:16127',
    'explorer-urls': 'http://lab.example:3001',
  });
  const { cloud, calls } = fakeCloud();
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, []);
  const [settings, signers] = calls.execute![0]! as [
    { chain: Chain },
    { payer: { address: string } },
  ];
  assert.equal(settings.chain.name, 'labnet');
  assert.match(signers.payer.address, /^tm/);
});

test('a free update is reported as paid by the network, with no transaction', async () => {
  const { core, outputs, written } = fakeCore({
    ...KEYS,
    mode: 'deploy',
    'max-flux': '50',
    'renew-days': '0',
  });
  const { cloud } = fakeCloud({ current: published({ description: 'before' }) });
  cloud.execute = (async () => ({
    txid: null,
    messageHash: 'm'.repeat(64),
    paidFlux: 0,
  })) as unknown as Cloud['execute'];
  await run({ core, cloud, read: read(v8App()) });
  assert.equal(outputs.action, 'update');
  assert.equal(outputs.txid, '');
  assert.equal(outputs['paid-flux'], '0');
  assert.ok(written.some((text) => text.includes('A free update, which the network pays')));
});

test('refuses to pay more than max-flux', async () => {
  const { core, failed } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '9.5' });
  const { cloud, calls } = fakeCloud({ requiredFlux: 10 });
  await run({ core, cloud, read: read(v8App()) });
  assert.match(failed[0] ?? '', /more than max-flux \(9\.5 FLUX\); nothing was paid/);
  assert.equal(calls.execute!.length, 0);
});

test('in plan mode warns of a price over the cap, and of a payer that cannot fund it', async () => {
  const { core, warnings, failed } = fakeCore({ ...KEYS, 'max-flux': '5' });
  await run({
    core,
    cloud: fakeCloud({ requiredFlux: 10, funded: false }).cloud,
    read: read(v8App()),
  });
  assert.deepEqual(failed, []);
  assert.ok(warnings.some((w) => /more than max-flux/.test(w)));
  assert.ok(warnings.some((w) => /cannot fund/.test(w)));
});

test('waits for the app when asked, against the message it replaces', async () => {
  const { core } = fakeCore({ ...KEYS, mode: 'deploy', 'max-flux': '50', 'wait-minutes': '3' });
  const { cloud, calls } = fakeCloud({ current: published() });
  await run({ core, cloud, read: read(v8App({ instances: 5 })) });
  const [, name, options] = calls.waitForApp![0]!;
  assert.equal(name, 'demo');
  assert.deepEqual(options, {
    txid: 't'.repeat(64),
    previousHash: 'a'.repeat(64),
    timeoutMs: 180000,
  });
});

test('refuses a specification of a version flux-apps-sdk cannot deploy', async () => {
  const { core, failed } = fakeCore(KEYS);
  await run({ core, cloud: fakeCloud().cloud, read: read({ ...v8App(), version: 10 }) });
  assert.match(failed[0] ?? '', /version 10 specification; this action deploys versions 1 to 9/);
});

test('refuses an app another owner holds', async () => {
  const { core, failed } = fakeCore(KEYS);
  const { cloud, calls } = fakeCloud({ current: published({ owner: PAYER.zelid }) });
  await run({ core, cloud, read: read(v8App()) });
  assert.match(failed[0] ?? '', /is registered by/);
  assert.equal(calls.plan!.length, 0);
});

test('reports an invalid specification field by field', async () => {
  const { core, failed } = fakeCore(KEYS);
  await run({ core, cloud: fakeCloud().cloud, read: read(v8App({ instances: 0 })) });
  assert.match(failed[0] ?? '', /^Specification is not valid:\n- instances: /);
});

test('leaves an unchanged private app alone, read back in the clear by its owner', async () => {
  const { core, outputs, failed } = fakeCore({ ...KEYS, private: 'true' });
  const current = await publishedSealed(v8App());
  const { cloud, calls } = fakeCloud({ current, opened: v8App() });
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'none');
  const [, owner, asked] = calls.openPublishedSpec![0]!;
  assert.equal((owner as { fluxId: string }).fluxId, OWNER.zelid);
  assert.equal(asked, current);
  assert.equal(calls.plan!.length, 0);
});

test('updates a changed private app, naming what changed', async () => {
  const { core, outputs, failed, written } = fakeCore({ ...KEYS, private: 'true' });
  const { cloud } = fakeCloud({ current: await publishedSealed(v8App()), opened: v8App() });
  await run({ core, cloud, read: read(v8App({ instances: 5 })) });
  assert.deepEqual(failed, []);
  assert.equal(outputs.action, 'update');
  assert.ok(written.some((line) => line === 'instances'));
});

test('updates an app published in the clear that is to be private, and the other way round', async () => {
  for (const [current, isPrivate] of [
    [published(), 'true'],
    [await publishedSealed(v8App()), 'false'],
  ] as const) {
    const { core, outputs, failed, written } = fakeCore({ ...KEYS, private: isPrivate });
    const { cloud } = fakeCloud({ current, opened: v8App() });
    await run({ core, cloud, read: read(v8App()) });
    assert.deepEqual(failed, []);
    assert.equal(outputs.action, 'update');
    assert.ok(written.some((list) => list.split('\n').includes('private')));
  }
});

test('fails with the reason a private app could not be read back', async () => {
  const { core, failed } = fakeCore({ ...KEYS, private: 'true' });
  const { cloud, calls } = fakeCloud({ current: await publishedSealed(v8App()) });
  cloud.openPublishedSpec = async () => {
    throw new Error('No node could open demo: busy. Try again in a minute.');
  };
  await run({ core, cloud, read: read(v8App()) });
  assert.deepEqual(failed, ['No node could open demo: busy. Try again in a minute.']);
  assert.equal(calls.plan!.length, 0);
});
