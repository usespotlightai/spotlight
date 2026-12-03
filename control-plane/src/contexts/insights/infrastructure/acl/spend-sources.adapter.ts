import type { SpendSourcesPort } from '@insights/application/ports/spend-sources.port';
import type { RunRequester } from '@insights/application/ports/work.port';
import {
  type SpendSource,
  spendSourceOf,
} from '@insights/domain/value-objects/spend-purpose';
import type { RunRequesterPurposesPort } from '@runs/application/ports/run-requester-labels.port';

export class SpendSources implements SpendSourcesPort {
  constructor(private readonly purposes: RunRequesterPurposesPort) {}

  async sourceOf(
    requester: RunRequester & { readonly team: string | null },
  ): Promise<SpendSource> {
    return spendSourceOf(requester, await this.purposes.purposeOf(requester));
  }
}
