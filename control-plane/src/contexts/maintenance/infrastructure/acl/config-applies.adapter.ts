import type { AppliedCommitsPort } from '@lines/application/ports/applied-commits.port';
import type { ConfigAppliesPort } from '@maintenance/application/ports/config-applies.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class ConfigApplies implements ConfigAppliesPort {
  constructor(private readonly applied: AppliedCommitsPort) {}

  firstAppliedAt(
    stationId: StationId,
    after: Date,
    upTo: Date,
  ): Promise<Date | null> {
    return this.applied.firstAppliedAt({ stationId, after, upTo });
  }
}
