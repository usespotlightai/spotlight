import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_RUNS = Symbol('MAINTENANCE_USAGE_RUNS');

export interface UsageRunsPlace {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly stationId: StationId;
}

export interface RunsAfterRead {
  readonly count: number;
  readonly after: Date;
  readonly otherThan: string | null;
}

export interface UsageRunsPort {
  readonly baselineRuns: number;

  latest(place: UsageRunsPlace, count: number): Promise<readonly UsageRun[]>;

  firstAfter(
    place: UsageRunsPlace,
    read: RunsAfterRead,
  ): Promise<readonly UsageRun[]>;
}
