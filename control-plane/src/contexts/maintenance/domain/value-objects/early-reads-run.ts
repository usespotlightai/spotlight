import type { EarlyRead } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  DigestCap,
  RunIdentity,
} from '@maintenance/domain/value-objects/digest-read';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';

export interface RunEarlyReads extends RunIdentity {
  readonly early: {
    readonly reads: readonly EarlyRead[];
    readonly calls: number;
    readonly cost: SpentCost | null;
    readonly changed: boolean;
    readonly droppedReads: number;
  } | null;
}

export type EarlyReadsRead =
  | { readonly kind: 'read'; readonly runs: readonly RunEarlyReads[] }
  | { readonly kind: 'cut'; readonly cap: DigestCap }
  | { readonly kind: 'undigested' };
