import type {
  PatternCanaryVerdict,
  SearchEndWaitsFor,
  SearchHandOver,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import type { SearchEvidence } from '@maintenance/domain/services/search-evidence';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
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
  // The pattern's per-run signal and where it was found, when a replay can show it; the search then compares on it.
  readonly evidence: SearchEvidence | null;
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

// How a merged config change was undone: by a revert pull request, or by an apply that brought back the config it was based on, when by is null.
interface SearchChangeRevert {
  readonly at: Date;
  readonly by: PullRequestUrl | null;
  readonly reason: string | null;
}

// What the newest canary of the pull request said of the pattern on the station's live tasks, and how sure that is.
interface SearchCanary {
  readonly pullRequest: PullRequestUrl;
  readonly verdict: PatternCanaryVerdict['kind'];
  readonly confidence: PatternCanaryVerdict['confidence'];
  readonly at: Date;
  readonly from: PatternCanaryVerdict['from'];
}

// The config pull request of the change a search proposed: open (its link null while not opened yet), kept while the file in the config's repository stops it, merged into a file of the config's repository, or closed without a merge, and why; and its canary, once one passed or failed.
export type SearchPullRequest = (
  | { readonly state: 'open'; readonly url: PullRequestUrl | null }
  | { readonly state: 'blocked'; readonly reason: string; readonly since: Date }
  | {
      readonly state: 'merged';
      readonly url: PullRequestUrl;
      readonly repository: string;
      readonly path: string;
      readonly mergedAt: Date;
      // The config fingerprints it was based on and proposed, and when Spotlight saw the station take it.
      readonly basedOn: string | null;
      readonly fingerprint: string | null;
      readonly appliedAt: Date | null;
      readonly revert: SearchChangeRevert | null;
    }
  | { readonly state: 'closed'; readonly reason: string }
) & { readonly canary?: SearchCanary };

// Where the station search that a pattern asked for is. Ended means it ended without a config change; gone means Spotlight holds no search that took the ask.
export type SearchProgress =
  | { readonly state: 'searching' | 'gone' }
  // It found candidates and waits for new tasks to prove them on; the pattern's slot is free meanwhile.
  | { readonly state: 'waiting'; readonly reason: string }
  | { readonly state: 'proposed'; readonly pullRequest: SearchPullRequest }
  | {
      readonly state: 'ended';
      readonly reason: string;
      readonly waitsFor: SearchEndWaitsFor;
      // The signal code of the pattern the search compared on, or null for the station's success.
      readonly comparedOn: string | null;
      readonly handOver: SearchHandOver | null;
    };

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
  readonly revisionId: string;
  readonly reason: string;
}

// A merged config change of a pattern's search that made it worse, to undo by a revert pull request.
export interface RevertRoute {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
}

interface Refused {
  readonly outcome: 'refused';
  readonly reason: string;
}

// The station says when it may take the search again by itself.
export type RouteOutcome =
  | { readonly outcome: 'requested' }
  | (Refused & { readonly retryAt: Date });

export type RetirementOutcome =
  | { readonly outcome: 'proposed'; readonly retirementId: string }
  | Refused;

export type RevertOutcome = { readonly outcome: 'proposed' } | Refused;

export interface RoutesPort {
  search(route: SearchRoute): Promise<RouteOutcome>;
  revert(route: RevertRoute): Promise<RevertOutcome>;
  progress(ask: SearchAsk): Promise<SearchProgress>;
  withdraw(withdrawal: SearchWithdrawal): Promise<void>;
  remember(route: MemoryRoute): Promise<string>;
  retire(route: RetirementRoute): Promise<RetirementOutcome>;
}
