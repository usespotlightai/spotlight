import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { SetupTimesRead } from '@maintenance/domain/value-objects/setup-time';

export const SETUP_TIMES = Symbol('MAINTENANCE_SETUP_TIMES');

export interface SetupTimesWindow {
  readonly after: Date;
  readonly until: Date;
  readonly runs: number;
  readonly shape: number;
}

export interface SetupTimesPort {
  timedBetween(
    place: UsageRunsPlace,
    read: SetupTimesWindow,
  ): Promise<SetupTimesRead>;
}
