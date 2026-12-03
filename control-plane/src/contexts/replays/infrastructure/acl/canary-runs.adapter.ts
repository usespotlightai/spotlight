import type {
  CanaryRunRef,
  CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { VariantRunsPort } from '@work/application/ports/variant-runs.port';

export class WorkCanaryRuns implements CanaryRunsPort {
  constructor(private readonly runs: VariantRunsPort) {}

  async of(canaryId: CanaryId): Promise<readonly CanaryRunRef[]> {
    return (await this.runs.ofVariant(canaryId.value)).map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      arm: each.arm,
    }));
  }

  liveAt(
    stationId: StationId,
    since: Date,
  ): Promise<readonly Omit<CanaryRunRef, 'arm'>[]> {
    return this.runs.liveAt(stationId.value, since);
  }
}
