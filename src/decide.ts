/**
 * What a run does with a specification: register it, update the app with it,
 * renew the app with it unchanged, or nothing.
 *
 * Every update restarts the app on every instance, changed or not, so an
 * unchanged app is renewed only once fewer than `renewDays` days of its term
 * are left. A changed app updated inside that window is renewed by the same
 * message (`renews`), so the change and the new term cost one message, one
 * payment and one restart.
 */

export type Decision =
  | { kind: 'register' }
  | { kind: 'update'; changes: string[]; daysLeft: number; renews: boolean }
  | { kind: 'renew'; daysLeft: number }
  | { kind: 'unchanged'; daysLeft: number };

export interface DecisionInput {
  /** flux-spec's canonical form of the specification to deploy. */
  local: Record<string, unknown>;
  /** flux-spec's canonical form of the published specification, in the clear; null when none is. */
  published: Record<string, unknown> | null;
  /** Whether the two differ in nothing but their term, as flux-spec's UpdatePolicy answers it. */
  contentUnchanged: boolean;
  /** Whether the specification is deployed sealed, and whether the published one is. */
  sealed: { local: boolean; published: boolean };
  /** Seconds left of the published app's term. */
  secondsLeft: number | null;
  renewDays: number;
}

const DAY_SECONDS = 86400;

/** The paths at which two canonical documents differ, in document order. */
export function differences(a: unknown, b: unknown, path = ''): string[] {
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (isRecord(a) && isRecord(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    return keys.flatMap((key) => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    return a.flatMap((item, i) => differences(item, b[i], `${path}[${i}]`));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [path || '(document)'];
}

export function decide({
  local,
  published,
  contentUnchanged,
  sealed,
  secondsLeft,
  renewDays,
}: DecisionInput): Decision {
  if (published === null) return { kind: 'register' };
  const changes = [
    ...(sealed.local === sealed.published ? [] : ['private']),
    ...(contentUnchanged ? [] : differences(published, local)),
  ];
  const daysLeft = Math.floor((secondsLeft ?? 0) / DAY_SECONDS);
  if (changes.length > 0)
    return { kind: 'update', changes, daysLeft, renews: daysLeft < renewDays };
  return daysLeft < renewDays ? { kind: 'renew', daysLeft } : { kind: 'unchanged', daysLeft };
}
