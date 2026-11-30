import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { RecordedRunsRead } from '@maintenance/domain/value-objects/digest-read';

export const USAGE_DIGESTS = Symbol('MAINTENANCE_USAGE_DIGESTS');

export interface UsageDigestsRead {
  readonly after: Date;
  readonly until: Date;
  readonly runs: number;
}

export interface UsageDigestsPort {
  between(
    place: UsageRunsPlace,
    read: UsageDigestsRead,
  ): Promise<RecordedRunsRead>;
}
