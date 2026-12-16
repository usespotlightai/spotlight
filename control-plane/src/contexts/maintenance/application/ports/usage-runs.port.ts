import type {
  UndecidedUsageRuns,
  UsageRun,
  UsageRunsKept,
} from '@maintenance/domain/value-objects/usage-run';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_RUNS = Symbol('MAINTENANCE_USAGE_RUNS');

export interface UsageRunsPlace {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly stationId: StationId;
}

export interface LatestRunsRead {
  readonly count: number;
  readonly kept: UsageRunsKept;
  readonly undecided: UndecidedUsageRuns;
}

export interface RunsBeforeRead {
  readonly count: number;
  readonly kept: UsageRunsKept;
  readonly from: Date;
  readonly before: Date;
  readonly setups: readonly string[];
}

export interface RunsAfterRead {
  readonly count: number;
  readonly kept: UsageRunsKept;
  readonly undecided: UndecidedUsageRuns;
  readonly after: Date;
  // The runs ran on another agent config than this one.
  readonly otherThan: string | null;
  // The runs ran on a known station config other than this one.
  readonly notOn: string | null;
}

export interface UsageRunsPort {
  readonly baselineRuns: number;

  latest(
    place: UsageRunsPlace,
    read: LatestRunsRead,
  ): Promise<readonly UsageRun[]>;

  lastBefore(
    place: UsageRunsPlace,
    read: RunsBeforeRead,
  ): Promise<readonly UsageRun[]>;

  firstAfter(
    place: UsageRunsPlace,
    read: RunsAfterRead,
  ): Promise<readonly UsageRun[]>;
}
