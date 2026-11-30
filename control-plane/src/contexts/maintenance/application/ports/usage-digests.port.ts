import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { UsageDigestRead } from '@maintenance/domain/value-objects/digest-read';

export interface UsageDigestsRead {
  readonly after: Date;
  readonly until: Date;
  readonly runs: number;
}

export interface UsageDigestsPort<Item> {
  between(
    place: UsageRunsPlace,
    read: UsageDigestsRead,
  ): Promise<UsageDigestRead<Item>>;
}
