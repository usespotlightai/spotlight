import type { WastedLookup } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  DigestCap,
  RunIdentity,
} from '@maintenance/domain/value-objects/digest-read';

export interface RunWastedLookups extends RunIdentity {
  readonly agentFingerprint: string | null;
  readonly pairs: readonly WastedLookup[] | null;
}

export type WastedLookupsRead =
  | { readonly kind: 'read'; readonly runs: readonly RunWastedLookups[] }
  | { readonly kind: 'cut'; readonly cap: DigestCap }
  | { readonly kind: 'undigested' };
