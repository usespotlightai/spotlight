import type { RunRequester } from '@insights/application/ports/work.port';
import type { SpendSource } from '@insights/domain/value-objects/spend-purpose';

export interface SpendSourcesPort {
  /** Where a run's spend came from: the purpose its owner names for it, or else its requester. */
  sourceOf(
    requester: RunRequester & { readonly team: string | null },
  ): Promise<SpendSource>;
}
