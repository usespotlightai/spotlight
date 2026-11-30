import type {
  SetupTimesPort,
  SetupTimesWindow,
} from '@maintenance/application/ports/setup-times.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import { runSetupOf } from '@maintenance/domain/services/usage-detectors/slow-setup';
import type { SetupTimesRead } from '@maintenance/domain/value-objects/setup-time';
import type { StationDigestsReader } from '@maintenance/infrastructure/persistence/drizzle/readers/station-digests.reader';

export class DrizzleSetupTimes implements SetupTimesPort {
  constructor(private readonly digests: StationDigestsReader) {}

  async timedBetween(
    place: UsageRunsPlace,
    read: SetupTimesWindow,
  ): Promise<SetupTimesRead> {
    const digested = await this.digests.between(place, read);

    if (digested.kind !== 'read') {
      return digested;
    }

    return {
      kind: 'read',
      runs: digested.runs.map(({ run, digests }) => ({
        runId: run.runId,
        taskId: run.taskId,
        beganAt: run.beganAt,
        setup: runSetupOf(digests),
      })),
    };
  }
}
