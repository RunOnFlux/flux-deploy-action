/**
 * The action's inputs, read and refused here so that nothing past this point
 * sees a malformed one.
 */

export type Mode = 'plan' | 'deploy';

export interface ActionInputs {
  /** Path to the specification document (`spec.json`). */
  spec: string;
  /** WIF of the app owner's Flux ID. */
  ownerKey: string;
  /** WIF of the address that pays. */
  paymentKey: string;
  /** `plan` spends nothing; `deploy` signs, broadcasts and pays. */
  mode: Mode;
  /** The most FLUX one deployment may cost; required to deploy. */
  maxFlux: number | null;
  /** Renew an unchanged app once fewer days than this are left of its term. */
  renewDays: number;
  /** Seal the specification (a private v8 app). */
  private: boolean;
  /** Minutes to wait for the app to be accepted and run; 0 waits for nothing. */
  waitMinutes: number;
  /** The chain whose rules the spec is judged and paid by: main, testnet or labnet. */
  chain: string;
  apiUrl: string | null;
  nodeUrl: string | null;
  explorerUrls: string[] | null;
  statsUrl: string | null;
  ratesUrl: string | null;
}

/** Reads one input by its action.yml name; an absent input reads as ''. */
export type InputReader = (name: string) => string;

function optional(read: InputReader, name: string): string | null {
  const value = read(name).trim();
  return value === '' ? null : value;
}

function required(read: InputReader, name: string): string {
  const value = optional(read, name);
  if (value === null) throw new Error(`Input ${name} is required.`);
  return value;
}

function bool(read: InputReader, name: string, fallback: boolean): boolean {
  const value = optional(read, name);
  if (value === null) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`Input ${name} must be true or false, not "${value}".`);
}

function wholeNumber(read: InputReader, name: string, fallback: number): number {
  const value = optional(read, name);
  if (value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(`Input ${name} must be a whole number of 0 or more, not "${value}".`);
  }
  return number;
}

export function readInputs(read: InputReader): ActionInputs {
  const mode = optional(read, 'mode') ?? 'plan';
  if (mode !== 'plan' && mode !== 'deploy') {
    throw new Error(`Input mode must be plan or deploy, not "${mode}".`);
  }

  const maxFluxText = optional(read, 'max-flux');
  let maxFlux: number | null = null;
  if (maxFluxText !== null) {
    maxFlux = Number(maxFluxText);
    if (!Number.isFinite(maxFlux) || maxFlux <= 0) {
      throw new Error(`Input max-flux must be a positive number of FLUX, not "${maxFluxText}".`);
    }
  }
  if (mode === 'deploy' && maxFlux === null) {
    throw new Error('Input max-flux is required to deploy: the most FLUX one deployment may cost.');
  }

  const explorers = optional(read, 'explorer-urls');
  return {
    spec: optional(read, 'spec') ?? 'spec.json',
    ownerKey: required(read, 'owner-key'),
    paymentKey: required(read, 'payment-key'),
    mode,
    maxFlux,
    renewDays: wholeNumber(read, 'renew-days', 7),
    private: bool(read, 'private', false),
    waitMinutes: wholeNumber(read, 'wait-minutes', 0),
    chain: optional(read, 'chain') ?? 'main',
    apiUrl: optional(read, 'api-url'),
    nodeUrl: optional(read, 'node-url'),
    explorerUrls:
      explorers === null
        ? null
        : explorers
            .split(',')
            .map((url) => url.trim())
            .filter(Boolean),
    statsUrl: optional(read, 'stats-url'),
    ratesUrl: optional(read, 'rates-url'),
  };
}
