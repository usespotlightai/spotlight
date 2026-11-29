import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { FailedCheck } from '@maintenance/domain/value-objects/failed-check';

export const HANDED_OVER_CHECKS = Symbol('MAINTENANCE_HANDED_OVER_CHECKS');

export interface FailedChecksRead {
  readonly after: Date;
  readonly until: Date;
  readonly runs: number;
  readonly perCheck: number;
  readonly outputTail: number;
}

export interface HandedOverChecksPort {
  failedBetween(
    place: UsageRunsPlace,
    read: FailedChecksRead,
  ): Promise<readonly FailedCheck[]>;
}
