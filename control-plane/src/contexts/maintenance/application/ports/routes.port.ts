import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const ROUTES = Symbol('MAINTENANCE_ROUTES');

export interface SearchRoute {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly requester: UserId;
  readonly hypothesis: string;
}

export interface MemoryRoute {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly notes: readonly number[];
  readonly summary: string;
}

export type SearchOutcome =
  | { readonly outcome: 'requested' }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface RoutesPort {
  search(route: SearchRoute): Promise<SearchOutcome>;
  remember(route: MemoryRoute): Promise<string>;
}
