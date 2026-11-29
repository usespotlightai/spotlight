import type { StationRunCountsPort } from '@insights/application/ports/station-run-counts.port';
import type {
  CountWindow,
  RunCountsPort,
} from '@maintenance/application/ports/run-counts.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class RunCounts implements RunCountsPort {
  constructor(private readonly counts: StationRunCountsPort) {}

  atStation(
    stationId: StationId,
    windows: readonly CountWindow[],
  ): Promise<readonly number[]> {
    return this.counts.between(stationId.value, windows);
  }
}
