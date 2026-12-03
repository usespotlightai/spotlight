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
  // Null when Spotlight asks by itself, for a line that searches by itself.
  readonly requester: UserId | null;
  readonly hypothesis: string;
}

export interface SearchAsk {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly stationId: StationId;
}

// Patterns that no longer wait for the searches they asked for at a station.
export interface SearchWithdrawal {
  readonly workspaceId: WorkspaceId;
  readonly stationId: StationId;
  readonly patternIds: readonly PatternId[];
}

// Where the station search that a pattern asked for is. Ended means it ended without a config change; gone means Spotlight holds no search that took the ask.
export type SearchProgress =
  | { readonly state: 'searching' | 'proposed' | 'gone' }
  | { readonly state: 'ended'; readonly reason: string };

type MemoryCitation =
  | { readonly from: 'person'; readonly notes: readonly number[] }
  | { readonly from: 'run'; readonly steps: readonly number[] };

export interface MemoryRoute {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly cites: MemoryCitation;
  readonly body: string;
}

export interface RetirementRoute {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly memoryId: string;
  readonly reason: string;
}

interface Refused {
  readonly outcome: 'refused';
  readonly reason: string;
}

export type RouteOutcome = { readonly outcome: 'requested' } | Refused;

export type RetirementOutcome =
  | { readonly outcome: 'proposed'; readonly upkeepId: string }
  | Refused;

export interface RoutesPort {
  search(route: SearchRoute): Promise<RouteOutcome>;
  progress(ask: SearchAsk): Promise<SearchProgress>;
  withdraw(withdrawal: SearchWithdrawal): Promise<void>;
  remember(route: MemoryRoute): Promise<string>;
  retire(route: RetirementRoute): Promise<RetirementOutcome>;
}
