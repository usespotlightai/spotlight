import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// One part of the station config a candidate changed; was and now are null when the part was added or removed.
export interface LessonDiff {
  readonly part: string;
  readonly name: string | null;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly was: string | null;
  readonly now: string | null;
}

export interface LessonChange {
  readonly candidateId: string;
  readonly hypothesis: string;
  readonly diff: readonly LessonDiff[];
}

/**
 * How far a candidate got:
 * - screened-out: replayed on the tasks the proposers saw, and not held out;
 * - gate-failed: held out, and not better on the held-out tasks;
 * - gate-regressed: held out and better there, but it broke the station's success;
 * - not-picked: held out, and not picked for another reason;
 * - picked: the search proposed it.
 */
export type CandidateStage =
  | 'screened-out'
  | 'gate-failed'
  | 'gate-regressed'
  | 'not-picked'
  | 'picked';

interface CandidateOutcome {
  readonly change: LessonChange;
  readonly stage: CandidateStage;
}

interface OutcomePullRequest {
  readonly candidateId: string;
  // Its link, or Spotlight's id for it before it opened.
  readonly ref: string;
  readonly state: 'open' | 'merged' | 'closed';
  // Why it closed without a merge, as Spotlight words it.
  readonly reason: string | null;
  readonly at: Date;
  readonly revert: {
    readonly at: Date;
    readonly by: string | null;
    readonly reason: string | null;
  } | null;
  // For a change proposed for a canary: whether one ran, Spotlight vouched for an unused skill's removal without one, or a person judged it.
  readonly canaryRoute: 'canary' | 'unused-removal' | 'person' | null;
}

interface OutcomeCanary {
  readonly id: string;
  readonly candidateId: string;
  // Inconclusive: its window ended before the pattern clearly went down.
  readonly result: 'passed' | 'worse' | 'inconclusive' | 'other';
  readonly confidence: 'high' | 'medium' | null;
  readonly at: Date;
}

/** What a station search a pattern asked for came to, as far as it went: the seed, its candidates, the pull request of its pick and that pull request's canary. */
export interface SearchOutcome {
  readonly searchId: string;
  readonly stationId: StationId;
  readonly patternIds: readonly PatternId[];
  readonly endedAt: Date;
  // Why its seed's replays did not show the pattern, when that stopped it.
  readonly notReplayProvable: string | null;
  readonly candidates: readonly CandidateOutcome[];
  readonly pullRequest: OutcomePullRequest | null;
  readonly canary: OutcomeCanary | null;
}
