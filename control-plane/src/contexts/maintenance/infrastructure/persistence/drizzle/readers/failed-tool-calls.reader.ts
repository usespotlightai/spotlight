import type {
  FailedToolCallsPort,
  FailedToolCallsRead,
} from '@maintenance/application/ports/failed-tool-calls.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import { runFailuresOf } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import type { ToolCallsRead } from '@maintenance/domain/value-objects/failed-tool-call';
import type { StationDigestsReader } from '@maintenance/infrastructure/persistence/drizzle/readers/station-digests.reader';

export class DrizzleFailedToolCalls implements FailedToolCallsPort {
  constructor(private readonly digests: StationDigestsReader) {}

  async failedBetween(
    place: UsageRunsPlace,
    read: FailedToolCallsRead,
  ): Promise<ToolCallsRead> {
    const digested = await this.digests.between(place, read);

    if (digested.kind !== 'read') {
      return digested;
    }

    return {
      kind: 'read',
      runs: digested.runs.map(({ run, digests }) => ({
        beganAt: run.beganAt,
        attempts: digests.length,
        unread: digests.filter((each) => each.state !== 'digested').length,
      })),
      failures: digested.runs.flatMap(({ run, digests }) =>
        runFailuresOf(run, digests),
      ),
    };
  }
}
