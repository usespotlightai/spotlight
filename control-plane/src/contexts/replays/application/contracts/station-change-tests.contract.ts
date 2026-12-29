import type {
  RequestRefusal,
  SetSkipReason,
} from '@replays/domain/services/search-schedule';
import type { StationChangeTestMode } from '@replays/domain/services/station-change-test';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface StationChangeTestRequest {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  // Null when Spotlight asks by itself: it only asks, and never proposes a config.
  readonly requester: UserId | null;
  readonly mode: StationChangeTestMode;
  readonly name: string;
  readonly hypothesis: string;
  readonly fields: unknown;
  // The search compares on this pattern, for Spotlight's ask or a person's own fix: it starts its own search, never joins one.
  readonly pattern?: PatternAim | null;
}

export type StationChangeRefusal =
  | 'station-gone'
  | 'may-not-spend'
  | 'not-replayable'
  | 'search-off'
  | 'no-replay-set'
  | 'search-running'
  | 'pattern-tasks-unreplayable'
  | 'pattern-tasks-without-room'
  | 'replay-set-in-use'
  | 'pattern-unaffordable'
  | 'source-drifted'
  | 'pattern-parts-removed'
  | RequestRefusal
  | SetSkipReason;

export const STATION_CHANGE_REFUSALS = [
  'station-gone',
  'may-not-spend',
  'not-replayable',
  'search-off',
  'no-replay-set',
  'result-pending',
  'search-running',
  'pattern-tasks-unreplayable',
  'pattern-tasks-without-room',
  'replay-set-in-use',
  'pattern-unaffordable',
  'source-drifted',
  'pattern-parts-removed',
  'request-limit',
  'pull-request-open',
  'monthly-ceiling',
  'no-agent',
  'set-too-small',
  'no-fresh-held-out',
  'ceiling-too-low',
  'noisy',
  'judge-unstable',
  'flaky-checks',
  'no-headroom',
  'replay-off-live',
  'replay-uncalibrated',
  'calibrating',
  'awaiting-live-runs',
  'control-underpowered',
] as const satisfies readonly StationChangeRefusal[];

export interface StationChangeTestScope {
  readonly mode: StationChangeTestMode;
  readonly searchedTasks: number;
  readonly heldOutTasks: number;
  readonly iterations: number;
}

export type StationChangeTestOutcome =
  | ({ readonly outcome: 'started' } & StationChangeTestScope)
  | ({
      readonly outcome: 'joined';
      readonly iteration: number;
    } & StationChangeTestScope)
  | {
      readonly outcome: 'invalid';
      readonly problems: readonly {
        readonly path: string;
        readonly reason: string;
      }[];
    }
  | {
      readonly outcome: 'refused';
      readonly code: StationChangeRefusal;
      readonly reason: string;
    };
