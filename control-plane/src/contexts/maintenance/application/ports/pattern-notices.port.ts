import type { SearchAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import type { SurfacedEvidence } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PATTERN_NOTICES = Symbol('PATTERN_NOTICES');

// ToTeam: the pattern goes to the team when it surfaces, at `at`. Its notice is shown again each time it surfaces.
export interface PatternNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly summary: string;
  readonly evidence: SurfacedEvidence;
  readonly toTeam: boolean;
  readonly at: Date;
}

// The station search of a pattern ended without a config change: why, and when.
export interface SearchEndNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  // The station the search tried to change, when the line still has it.
  readonly stationName: string | null;
  readonly reason: string;
  readonly at: Date;
}

// Spotlight searches a pattern again by itself after its last search ended with a verdict, and why.
export interface SearchedAgainNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly stationName: string | null;
  readonly why: SearchAgain;
  readonly endedAt: Date;
  readonly at: Date;
}

// A person reverted the fix of a pattern: by which pull request, why when the revert says, and when. RevertedBy is null when an apply brought back the station config from before it.
export interface FixRevertNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly revertedBy: PullRequestUrl | null;
  readonly reason: string | null;
  readonly at: Date;
}

// The pattern came back more often after its search's config change merged, or Insights measured the station worse after one whose pattern Spotlight cannot count on each run: Spotlight suggests reverting it, and never reverts it by itself.
export interface RevertSuggestion {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly pullRequest: PullRequestUrl;
  readonly before: string;
  readonly after: string;
  // Undefined on an event recorded before the station's corrections were counted.
  readonly counts:
    | 'pattern'
    | 'station-corrections'
    | 'station-outcome'
    | undefined;
  // Absent when the verdict read the whole window.
  readonly afterDays: number | null | undefined;
  // Whether after counts since the station took the change, on a later day than the merge.
  readonly sinceTake: boolean | undefined;
}

export interface PatternNoticesPort {
  surfaced(notice: PatternNotice): Promise<void>;
  searchEnded(notice: SearchEndNotice): Promise<void>;
  searchedAgain(notice: SearchedAgainNotice): Promise<void>;
  fixReverted(notice: FixRevertNotice): Promise<void>;

  // Resolves the notice of the revert at revertedAt: the pattern no longer waits because of it.
  revertPassed(
    patternId: PatternId,
    teamId: TeamId,
    revertedAt: Date,
  ): Promise<void>;
  revertSuggested(notice: RevertSuggestion): Promise<void>;
  // At: when the pattern settled, so that a settling from before it surfaced again leaves its notice open.
  settled(patternId: PatternId, teamId: TeamId, at: Date): Promise<void>;
}
