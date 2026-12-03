export const SEARCH_OUTCOMES = Symbol('SEARCH_OUTCOMES');

type SearchCandidateStage =
  | 'screened-out'
  | 'gate-failed'
  | 'gate-regressed'
  | 'not-picked'
  | 'picked';

interface SearchCandidateOutcome {
  readonly candidateId: string;
  readonly hypothesis: string;
  readonly changes: readonly {
    readonly part: string;
    readonly name: string | null;
    readonly kind: 'added' | 'removed' | 'changed';
    readonly was: string | null;
    readonly now: string | null;
  }[];
  readonly stage: SearchCandidateStage;
}

/**
 * What a station search came to, for a context that asked it for candidates by name:
 * - notReplayProvable: why it stopped when its seed's replays did not show the pattern it aimed at;
 * - candidates: each agent or requested candidate whose replay finished, and how far it got;
 * - pullRequest and canary: the config pull request of its pick, and the newest canary of that pull request that ended.
 */
export interface SearchOutcome {
  readonly searchId: string;
  readonly workspaceId: string;
  readonly stationId: string;
  readonly asks: readonly string[];
  readonly endedAt: Date;
  readonly notReplayProvable: string | null;
  readonly candidates: readonly SearchCandidateOutcome[];
  readonly pullRequest: {
    readonly id: string;
    readonly candidateId: string;
    readonly url: string | null;
    readonly state: 'open' | 'merged' | 'closed';
    readonly reason: string | null;
    readonly at: Date;
    readonly revert: {
      readonly at: Date;
      readonly by: string | null;
      readonly reason: string | null;
    } | null;
    // For a change proposed for a canary: whether one ran, Spotlight vouched for an unused skill's removal without one, or a person judged it.
    readonly canaryRoute: 'canary' | 'unused-removal' | 'person' | null;
  } | null;
  readonly canary: {
    readonly id: string;
    readonly candidateId: string;
    readonly result: 'passed' | 'worse' | 'inconclusive' | 'other';
    // How sure the canary's own verdict is; medium for a pass or an unclear end within a volume-sized margin, null for an end that is no verdict.
    readonly confidence: 'high' | 'medium' | null;
    readonly at: Date;
  } | null;
}

export interface SearchOutcomesPort {
  // Null while the search still runs.
  ofSearch(searchId: string): Promise<SearchOutcome | null>;
  ofPullRequest(pullRequestId: string): Promise<SearchOutcome | null>;
}
