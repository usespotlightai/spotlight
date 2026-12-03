import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const APPLIED_COMMITS = Symbol('LINES_APPLIED_COMMITS');

export interface AppliedWindow {
  readonly stationId: StationId;
  readonly after: Date;
  readonly upTo: Date;
}

export interface AppliedCommitsPort {
  lastAppliedWithin(window: AppliedWindow): Promise<SourceCommit | null>;

  firstAppliedAt(window: AppliedWindow): Promise<Date | null>;
}
