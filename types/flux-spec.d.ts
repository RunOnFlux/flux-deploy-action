// The parts of flux-spec this action reads. flux-spec is plain ESM JavaScript
// with no bundled declarations.

declare module '@runonflux/flux-spec' {
  export class Chain {
    static named(name: string): Chain;
    readonly name: string;
  }

  export const ValidationPurpose: { readonly REGISTRATION: string };

  export interface ValidationEntry {
    path: Array<string | number>;
    code: string;
    message: string;
  }

  export class ValidationError extends Error {
    errors: ValidationEntry[];
    static isValidationError(error: unknown): error is ValidationError;
  }

  export interface AppSpec {
    readonly name: string;
    readonly version: number;
    toCanonical(): Record<string, unknown> | null;
  }

  export interface AppSpecClass {
    fromSubmission(
      blob: object,
      context: { purpose: string; chain: Chain; height?: number },
    ): AppSpec;
  }

  export const FluxAppSpecBase: {
    getVersionClass(version: number): AppSpecClass | undefined;
  };

  /** A private app's spec, readable, with no wire form. */
  export const OpenedSpec: {
    /** Validate a new private spec under the private rules. */
    fromSubmission(
      blob: object,
      context: { purpose: string; chain: Chain; height?: number },
    ): AppSpec;
  };
}

declare module '@runonflux/flux-spec-backend' {
  import type { AppSpec, Chain } from '@runonflux/flux-spec';

  /** A spec as the network registered it, with that registration's chain facts. */
  export class RegisteredSpec {
    static deserialize(doc: object, context: { chain: Chain }): RegisteredSpec;
    readonly spec: AppSpec;
    readonly isEncrypted: boolean;
    remainingSeconds(tipBlockTime: number, currentHeight: number): number;
  }

  export function deserializeSpec(doc: object, context: { chain: Chain; height?: number }): AppSpec;
}
