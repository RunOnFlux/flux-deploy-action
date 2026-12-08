/**
 * One run of the action: decide what the specification needs, price it, and in
 * deploy mode pay for it — never more than `max-flux`.
 *
 * flux-apps-sdk and the GitHub Actions toolkit arrive as arguments, so a test can
 * drive a whole run without a network or a runner.
 */

import { readFile } from 'fs/promises';
import {
  Chain,
  UpdatePolicy,
  ValidationError,
  ValidationPurpose,
  type SpecDocument,
} from '@runonflux/flux-spec';
import { RegisteredSpec, versionClassFor } from '@runonflux/flux-spec-backend';
import type * as FluxAppsSdk from '@runonflux/flux-apps-sdk';
import type { FluxAppsSettings, OwnerSigner, PublishedSpec } from '@runonflux/flux-apps-sdk';
import { readInputs, type ActionInputs } from './inputs.js';
import { decide, type Decision } from './decide.js';

/** The parts of @actions/core a run uses. */
export interface Core {
  getInput(name: string): string;
  setSecret(secret: string): void;
  setOutput(name: string, value: string): void;
  info(message: string): void;
  warning(message: string): void;
  setFailed(message: string): void;
  summary: {
    addHeading(text: string, level?: number): Core['summary'];
    addTable(rows: Array<Array<string | { data: string; header?: boolean }>>): Core['summary'];
    addList(items: string[]): Core['summary'];
    addRaw(text: string, addEOL?: boolean): Core['summary'];
    write(): Promise<unknown>;
  };
}

/** The parts of @runonflux/flux-apps-sdk a run uses. */
export type Cloud = Pick<
  typeof FluxAppsSdk,
  | 'MAINNET_ENDPOINTS'
  | 'api'
  | 'publishedSpec'
  | 'openPublishedSpec'
  | 'chainTip'
  | 'plan'
  | 'execute'
  | 'waitForApp'
  | 'ownerSignerFromWif'
  | 'paymentSignerFromWif'
>;

export interface Deps {
  core: Core;
  cloud: Cloud;
  read?: (path: string) => Promise<string>;
}

/** The highest spec version flux-apps-sdk deploys. */
const LATEST_DEPLOYABLE_VERSION = 9;

function settingsFor(inputs: ActionInputs, cloud: Cloud): FluxAppsSettings {
  const chain = Chain.named(inputs.chain);
  const mainnet = inputs.chain === 'main' ? cloud.MAINNET_ENDPOINTS : null;
  const apiUrl = inputs.apiUrl ?? mainnet?.apiUrl;
  const explorerUrls = inputs.explorerUrls ?? mainnet?.explorerUrls;
  if (!apiUrl || !explorerUrls) {
    throw new Error(
      `Chain ${inputs.chain} has no default endpoints: set api-url and explorer-urls.`,
    );
  }
  return {
    chain,
    apiUrl,
    nodeUrl: inputs.nodeUrl ?? undefined,
    explorerUrls,
    requestTimeoutMs: mainnet?.requestTimeoutMs ?? 60000,
  };
}

function describe(error: unknown): string {
  if (ValidationError.isValidationError(error)) {
    const entries = error.errors.map((e) => `${e.path.join('.') || '(document)'}: ${e.message}`);
    return `Specification is not valid:\n- ${entries.join('\n- ')}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * flux-spec's spec of a document to deploy, owned by `owner`, judged at
 * `height`: a private one under the private rules, as an OpenedSpec.
 */
function localSpec(
  doc: SpecDocument,
  owner: string,
  chain: Chain,
  height: number,
  isPrivate: boolean,
) {
  const blob = { ...doc, owner };
  const context = { purpose: ValidationPurpose.REGISTRATION, chain, height };
  const VersionClass = versionClassFor(doc.version);
  if (!VersionClass) throw new Error(`flux-spec has no class for spec version ${doc.version}.`);
  const spec = isPrivate
    ? VersionClass.fromPrivateSubmission(blob, context)
    : VersionClass.fromSubmission(blob, context);
  return spec;
}

async function decideFor(
  doc: SpecDocument,
  owner: OwnerSigner,
  published: PublishedSpec | null,
  inputs: ActionInputs,
  settings: FluxAppsSettings,
  cloud: Cloud,
  log: (m: string) => void,
): Promise<Decision> {
  const tip = await cloud.chainTip(cloud.api(settings));
  const spec = localSpec(doc, owner.fluxId, settings.chain, tip.height, inputs.private);
  const local = spec.toCanonical() ?? {};
  if (!published) {
    return decide({
      local,
      published: null,
      contentUnchanged: false,
      sealed: { local: inputs.private, published: false },
      secondsLeft: null,
      renewDays: inputs.renewDays,
    });
  }
  const registered = RegisteredSpec.deserialize(published, { chain: settings.chain });
  const readable = await cloud.openPublishedSpec(settings, owner, published, log);
  return decide({
    local,
    published: readable.toCanonical() ?? {},
    // The term is the renewal's to change, not an edit: an update that keeps it
    // publishes the blocks left, never the spec's own.
    contentUnchanged: UpdatePolicy.contentUnchangedForRenewal(readable, spec),
    sealed: { local: inputs.private, published: registered.isEncrypted },
    secondsLeft: registered.remainingSeconds(tip.time, tip.height),
    renewDays: inputs.renewDays,
  });
}

function summariseDecision(decision: Decision): string {
  switch (decision.kind) {
    case 'register':
      return 'Register: no app of this name is published.';
    case 'update':
      return decision.renews
        ? `Update and renew: ${decision.changes.length} field(s) differ from the published specification, ${decision.daysLeft} day(s) of its term left.`
        : `Update: ${decision.changes.length} field(s) differ from the published specification.`;
    case 'renew':
      return `Renew: unchanged, ${decision.daysLeft} day(s) of its term left.`;
    default:
      return `Unchanged, ${decision.daysLeft} day(s) of its term left: nothing to do.`;
  }
}

export async function run({
  core,
  cloud,
  read = (path) => readFile(path, 'utf8'),
}: Deps): Promise<void> {
  try {
    const inputs = readInputs((name) => core.getInput(name));
    core.setSecret(inputs.ownerKey);
    core.setSecret(inputs.paymentKey);

    const doc = JSON.parse(await read(inputs.spec)) as SpecDocument;
    if (!(doc.version <= LATEST_DEPLOYABLE_VERSION)) {
      throw new Error(
        `${inputs.spec} is a version ${doc.version} specification; this action deploys versions 1 to ${LATEST_DEPLOYABLE_VERSION}.`,
      );
    }

    const settings = settingsFor(inputs, cloud);
    const signers = {
      owner: cloud.ownerSignerFromWif(inputs.ownerKey),
      payer: cloud.paymentSignerFromWif(inputs.paymentKey, settings.chain),
    };
    const published = await cloud.publishedSpec(cloud.api(settings), doc.name);
    if (published && published.owner !== signers.owner.fluxId) {
      throw new Error(`${doc.name} is registered by ${published.owner}, not by this owner key.`);
    }

    const decision = await decideFor(doc, signers.owner, published, inputs, settings, cloud, (m) =>
      core.info(m),
    );
    core.info(summariseDecision(decision));
    core.setOutput('action', decision.kind === 'unchanged' ? 'none' : decision.kind);
    const summary = core.summary.addHeading(`Flux deployment of ${doc.name}`, 2);
    summary.addRaw(summariseDecision(decision), true);
    if (decision.kind === 'update') summary.addList(decision.changes);
    if (decision.kind === 'unchanged') {
      await summary.write();
      return;
    }

    const planned = await cloud.plan(settings, signers, doc, {
      private: inputs.private,
      extend: decision.kind === 'renew' || (decision.kind === 'update' && decision.renews),
      log: (m) => core.info(m),
    });
    const overCap = inputs.maxFlux !== null && planned.requiredFlux > inputs.maxFlux;
    summary.addTable([
      [
        { data: 'Price', header: true },
        { data: 'Payer', header: true },
        { data: 'Balance', header: true },
        { data: 'Cap', header: true },
      ],
      [
        `${planned.quote.flux} FLUX${planned.quote.usd === null ? '' : ` ($${planned.quote.usd})`}, about ${planned.requiredFlux} FLUX with the fee`,
        planned.payer,
        `${planned.balanceFlux} FLUX`,
        inputs.maxFlux === null ? 'none' : `${inputs.maxFlux} FLUX`,
      ],
    ]);
    for (const warning of planned.warnings) {
      core.warning(warning);
      summary.addRaw(`Warning: ${warning}`, true);
    }

    if (inputs.mode === 'plan') {
      if (overCap)
        core.warning(`Deploying would cost more than max-flux (${inputs.maxFlux} FLUX).`);
      if (!planned.funded) core.warning(`${planned.payer} cannot fund this deployment yet.`);
      await summary.write();
      return;
    }

    if (overCap) {
      throw new Error(
        `Deploying would cost about ${planned.requiredFlux} FLUX, more than max-flux (${inputs.maxFlux} FLUX); nothing was paid.`,
      );
    }
    const result = await cloud.execute(settings, signers, planned, (m) => core.info(m), {
      maxFlux: inputs.maxFlux,
    });
    core.setOutput('txid', result.txid ?? '');
    core.setOutput('message-hash', result.messageHash);
    core.setOutput('paid-flux', String(result.paidFlux));
    summary.addRaw(
      result.txid === null
        ? `A free update, which the network pays; message ${result.messageHash}.`
        : `Paid ${result.paidFlux} FLUX in ${result.txid}; message ${result.messageHash}.`,
      true,
    );

    if (inputs.waitMinutes > 0) {
      const waited = await cloud.waitForApp(settings, doc.name, {
        txid: result.txid,
        previousHash: published?.hash,
        timeoutMs: inputs.waitMinutes * 60 * 1000,
      });
      const state = waited.done
        ? `running on ${waited.instances.length} of ${waited.wantedInstances} instances`
        : `not yet running after ${inputs.waitMinutes} minute(s): accepted ${waited.accepted ? 'yes' : 'no'}, ${waited.instances.length} of ${waited.wantedInstances} instances`;
      summary.addRaw(`The app is ${state}.`, true);
      if (!waited.done) core.warning(`The app is ${state}.`);
    }
    await summary.write();
  } catch (error) {
    core.setFailed(describe(error));
  }
}
