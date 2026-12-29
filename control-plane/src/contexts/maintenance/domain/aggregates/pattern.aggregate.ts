import { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import { PatternChangeWorse } from '@maintenance/domain/events/pattern-change-worse.event';
import { PatternChecked } from '@maintenance/domain/events/pattern-checked.event';
import { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import { PatternRevertOver } from '@maintenance/domain/events/pattern-revert-over.event';
import { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import {
  PatternSearchedAgain,
  type SearchAgain,
} from '@maintenance/domain/events/pattern-searched-again.event';
import { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import {
  PatternSurfaced,
  type SurfacedEvidence,
} from '@maintenance/domain/events/pattern-surfaced.event';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  PATTERN_LIFECYCLE,
  type PatternDismissing,
  type PatternState,
  type PatternSurfacing,
} from '@maintenance/domain/lifecycles/pattern.lifecycle';
import {
  CHANGE_VERDICT_WINDOW_MS,
  type ChangeVerdict,
  type RecurrenceBasis,
  type Recurrences,
  untakenWords,
} from '@maintenance/domain/services/config-change-verdict';
import {
  configFixOutcomeOf,
  type StationConfigRead,
} from '@maintenance/domain/services/config-fix';
import {
  type FixProof,
  sameFixProof,
} from '@maintenance/domain/services/fix-proof';
import { namesStationConfig } from '@maintenance/domain/services/hand-back';
import { outsideChangeDefersUntil } from '@maintenance/domain/services/outside-change';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import {
  usagePatternTypeOf,
  usagePatternTypesOf,
} from '@maintenance/domain/services/usage-pattern-type';
import type { ConfigCause } from '@maintenance/domain/value-objects/config-cause';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  revertedAfter,
  type TimedRevert,
} from '@maintenance/domain/value-objects/correction-revert';
import type { CorrectionMaker } from '@maintenance/domain/value-objects/correction-source';
import {
  allEnded,
  type FixPullRequest,
  type FixTask,
  landedAgainAt,
  madeNoEarlierThan,
  mergedSince,
  lastMergedAt,
} from '@maintenance/domain/value-objects/fix-pull-request';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type {
  PatternFilingKind,
  PatternRoute,
} from '@maintenance/domain/value-objects/pattern-route';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import {
  type CorrectionPatternType,
  isCorrectionPatternType,
  type PatternType,
} from '@maintenance/domain/value-objects/pattern-type';
import type { ConfigFixPart } from '@maintenance/domain/value-objects/run-config';
import {
  COMEBACK_TIMES,
  comebackMeasureOf,
  DAY_MS,
  memoryRouteOf,
  USAGE_DETECTOR_RULES,
  type UsageDetector,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const READY_CORRECTIONS = 3;

const READY_TASKS = 2;

export const READY_WITHIN_MS = 14 * DAY_MS;

export const READY_AT = {
  seen: READY_CORRECTIONS,
  tasks: READY_TASKS,
  withinMs: READY_WITHIN_MS,
} as const;

export type PatternFilingBlock = 'not-waiting' | 'search-asked';

export const teamPatternUnfiled = (): InvalidPatternError =>
  new InvalidPatternError(
    'is about how the team works, so it settles from when it surfaces and is never filed',
  );

export const RESOLVED_AFTER_MS = 30 * DAY_MS;

export const DISMISSED_FOR_MS = 90 * DAY_MS;

export const MAX_DISMISSAL_REASON = 500;

export const WITHDRAWN_UNSEEN_MS = 30 * DAY_MS;

export const SEARCH_CLAIM_MS = 10 * 60 * 1_000;

// The station says when it may take a refused search again (replays' request reset or recheck); Spotlight asks again then, or at once when the refusal is lifted.
const refusalWaitedOut = (refusal: PatternSearchRefusal, now: Date): boolean =>
  now.getTime() >= refusal.retryAt.getTime();

// A day: a person's stop holds for the day, and what stopped the search (the live config, calibration, the seed's spend) has time to change.
export const SEARCH_RESTARTED_AFTER_MS = 24 * 60 * 60 * 1_000;

export interface PatternMember {
  readonly correctionId: CorrectionId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly at: Date;
  // Who made the correction: a person, or an agent such as the line's own review station.
  readonly by: CorrectionMaker;
  // Whether it says that a pull request of its task was reverted.
  readonly revert: boolean;
}

export interface PatternDismissal {
  readonly by: UserId | null;
  readonly at: Date;
  readonly until: Date;
  /** Why the person dismissed it, when they said. */
  readonly reason: string | null;
}

// The last station search the pattern went to ended without a config change: when, and why. Kept while the pattern waits for the team.
// Team: the team changes the config by hand or dismisses it. Canary: replay cannot prove a fix, so a canary on live tasks has to.
// Apply: its change merged, but Spotlight did not see the station take it in time, so a person has to apply it. Applied: the station took it since.
// Retry: the search stopped without a verdict on the pattern, such as a person's stop, so Spotlight asks again after a while.
export type SearchEndWaitsFor =
  | 'team'
  | 'canary'
  | 'retry'
  | 'apply'
  | 'applied';

// What a search compared on when it ended with a verdict: the pattern's signal code, or the station's success. Null where Spotlight did not keep it, as for a change a person closed.
export const ON_STATION_SUCCESS = 'success';

export interface PatternSearchEnd {
  readonly at: Date;
  readonly reason: string;
  readonly waitsFor: SearchEndWaitsFor;
  readonly comparedOn: string | null;
  // The tasks a usage pattern was found on when the search ended.
  readonly seenTasks: number | null;
  readonly handOver: SearchHandOver | null;
}

export interface SearchHandOverChange {
  readonly part: string;
  readonly name: string | null;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly was: string | null;
  readonly now: string | null;
}

// The best candidate the search left to a person: what it changes and why, which the team may open as a config pull request.
export interface SearchHandOver {
  readonly searchId: string;
  readonly candidate: string;
  readonly evidence: string;
  readonly changes: readonly SearchHandOverChange[];
}

// Spotlight asked for a station search for the pattern by itself, and the station refused it: when, and why. Kept while the pattern waits for the team.
export interface PatternSearchRefusal {
  readonly at: Date;
  readonly reason: string;
  // When the station said it may take the search again by itself.
  readonly retryAt: Date;
}

// A merged fix that changed files of the line's station config. While the pattern is fixing, Spotlight checks that the runs of its station took the new config.
// - files: the files of the station config the fix changed, by their path in the folder of the line's Terraform. Null for a fix merged before Spotlight kept them, which is checked by the whole config of the station.
// - unappliedAt: when Spotlight found that the runs did not take it; it is kept while the pattern waits for the team.
// - unappliedParts: the parts of the config the fix changed that the runs still used from before it, when Spotlight knew the files.
export interface CheckedConfigFix {
  readonly mergedAt: Date;
  readonly files: readonly string[] | null;
  readonly unappliedAt: null;
  readonly unappliedParts: null;
}

type UnappliedConfigFix = {
  readonly mergedAt: Date;
  readonly unappliedAt: Date;
} & (
  | { readonly files: null; readonly unappliedParts: null }
  | {
      readonly files: readonly string[];
      readonly unappliedParts: readonly ConfigFixPart[] | null;
    }
);

export type PatternConfigFix = CheckedConfigFix | UnappliedConfigFix;

// A person reverted the merged fix of the task the pattern was filed to, or of the config change its search proposed: when, by which pull request, and why when the revert says, and the pull request of the fix when it is known. By is null when an apply brought back the station config from before the fix, which is then known. Kept while the pattern waits for the team.
// madeAt: when it was reverted, or null when that is not known. at: the same, or when the pattern went back to the team when it is not known; its notice goes by it.
export interface PatternFixRevert {
  readonly at: Date;
  readonly madeAt: Date | null;
  readonly by: PullRequestUrl | null;
  readonly reason: string | null;
  readonly fix: PullRequestUrl | null;
}

// The agent of its maintenance task handed the task back without a change, since the cause is not in the code it works on. Kept while the pattern waits for the team, so that Spotlight does not file it to a task again by itself.
export interface PatternHandBack {
  readonly at: Date;
  readonly taskId: TaskId;
  readonly reason: string;
}

// The config change a station search proposed for it merged: by which pull request, when, and Spotlight's before/after verdict once the window after the merge passed. Kept until the pattern goes to another search or the change is undone, so the verdict outlives a reopen and a fix by other means.
export interface PatternSearchFix {
  readonly pullRequest: PullRequestUrl;
  readonly mergedAt: Date;
  // The config fingerprints the change was based on and proposed; null when not kept.
  readonly basedOn: string | null;
  readonly fingerprint: string | null;
  // On Spotlight's clock, when it saw the station take the change; null until then, and always when the fingerprint is not kept.
  readonly takenAt: Date | null;
  // Only of a change that merged before Spotlight kept the take on its own: when it saw the station take the change, or heard of the merge.
  readonly liveSince: Date | null;
  readonly verdict: ChangeVerdict | null;
  // A usage pattern's recurrences in the window before the merge, kept as read on the most runs: run digests are purged after 30 days.
  readonly before?: Recurrences;
}

// An outside change: a change to the run config of its station (the config without its judge) that its own searches did not make, such as a scheduled search's merged pull request or a person's change, live after its evidence. Its own search waits until the runs on it measure the pattern, for a week at most (R11-P2-82).
export interface PatternOutsideChange {
  // The run config the station took, and the one its evidence ran on: no run on that one counts for the change.
  readonly fingerprint: string;
  readonly basedOn: string;
  // On Spotlight's clock, when it saw the station take the change.
  readonly liveSince: Date;
  // Until when its own search waits; after it, the search goes ahead unless the runs measured the pattern lower.
  readonly until: Date;
  // The merged pull request that made it, and that pull request's search; null when Spotlight knows neither.
  readonly pullRequest: PullRequestUrl | null;
  readonly searchId: string | null;
}

// The station's live run config as Spotlight reads it: null when it cannot; the search whose merged pull request made it, null when none did; and the patterns that search aimed at, null when none (R11-P1-102).
export interface PatternLiveRunConfig {
  readonly fingerprint: string | null;
  readonly searchId: string | null;
  readonly aim: readonly PatternId[] | null;
}

export interface PatternVerdictDue {
  readonly fix: PatternSearchFix;
  readonly by: Date;
  readonly vouchedBy: PatternCanaryVerdict['from'] | null;
}

// The config pull request of its search waits for the station's file in the repository: Spotlight keeps the pick and tries again. Kept only while the pattern waits for that change to merge.
export interface PatternSearchBlock {
  readonly since: Date;
  readonly reason: string;
}

// A config pull request of its search that merged: which, into which files of the line's station config (null when Spotlight cannot tell, so it checks the whole config), and when.
export interface MergedConfigChange {
  readonly pullRequest: PullRequestUrl;
  readonly files: readonly string[] | null;
  readonly mergedAt: Date;
  // The config fingerprints it was based on and proposed, and on Spotlight's clock when it saw the station take it.
  readonly basedOn: string | null;
  readonly fingerprint: string | null;
  readonly takenAt: Date | null;
}

// Spotlight's verdict on the head of an open pull request of the pattern's fix: whether it shows that the fix removes the cause. Kept while the fix is filed or fixing.
export interface PatternFixProof {
  readonly pullRequest: string;
  readonly head: string;
  readonly proof: FixProof;
  readonly at: Date;
}

export interface PatternHistory {
  readonly filed: number;
  readonly merged: number;
  readonly closed: number;
  readonly dismissed: number;
}

const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

// With its last filing counted as closed: its fix was reverted, whether or not it counted as merged by then.
const undoneOf = (
  history: PatternHistory,
  countedAsMerged: boolean,
): PatternHistory => ({
  ...history,
  merged: countedAsMerged ? Math.max(0, history.merged - 1) : history.merged,
  closed: history.closed + 1,
});

const NO_HISTORY: PatternHistory = {
  filed: 0,
  merged: 0,
  closed: 0,
  dismissed: 0,
};

export interface PatternTally {
  readonly seen: number;
  readonly tasks: number;
}

export interface CorrectionEvidence {
  readonly source: 'corrections';
  readonly members: readonly PatternMember[];
  readonly historyCheck: HistoryCheck | null;
  // A change when left out.
  readonly concerns?: PatternConcern;
}

export interface UsageEvidence {
  readonly source: 'usage';
  readonly detector: UsageDetector;
  readonly stationId: StationId;
  readonly finding: UsageFinding;
  readonly settling: UsageSettlingProgress | null;
}

export type PatternEvidence = CorrectionEvidence | UsageEvidence;

export type UsageSettling =
  | { readonly kind: 'waiting'; readonly progress: UsageSettlingProgress }
  | { readonly kind: 'under' }
  | { readonly kind: 'over'; readonly finding: UsageFinding }
  | { readonly kind: 'reviewing' }
  | { readonly kind: 'kept'; readonly until: Date }
  | { readonly kind: 'incomparable' };

export type MemoryHold =
  | { readonly kind: 'none' }
  | { readonly kind: 'reviewing' }
  | { readonly kind: 'kept'; readonly until: Date };

interface WaitingForTheTeam {
  readonly searchClaimedAt: Date | null;
  readonly searchEnd: PatternSearchEnd | null;
  readonly searchRefusal: PatternSearchRefusal | null;
  // When Spotlight last failed to start the search it asked for by itself, by an error rather than the station's refusal.
  readonly searchFailedAt: Date | null;
  readonly configFix: UnappliedConfigFix | null;
  readonly fixRevert: PatternFixRevert | null;
  readonly handBack: PatternHandBack | null;
  // The task whose fix it came back after, so that a revert of that fix heard only later is still its own.
  readonly cameBackAfter: TaskId | null;
}

type TaskRoute = Extract<PatternRoute, { kind: 'task' }>;
type SearchRoute = Extract<PatternRoute, { kind: 'search' }>;

interface Fixed {
  readonly surfacedAt: Date;
  readonly route: PatternRoute;
  readonly fixingSince: Date;
}

type FixingRoute =
  | {
      route: TaskRoute;
      fixingSince: Date;
      configFix: CheckedConfigFix | null;
      fixProofs: readonly PatternFixProof[];
    }
  | {
      route: SearchRoute;
      fixingSince: Date;
      configFix: CheckedConfigFix | null;
    }
  | { route: SearchRoute; fixingSince: null; configFix: null }
  | {
      route: Exclude<PatternRoute, TaskRoute | SearchRoute>;
      fixingSince: Date;
      configFix: null;
    };

export type PatternStage = StateOf<
  PatternState,
  {
    watching: object;
    surfaced: WaitingForTheTeam & { surfacedAt: Date };
    filed: {
      surfacedAt: Date;
      route: TaskRoute;
      fixProofs: readonly PatternFixProof[];
    };
    fixing: { surfacedAt: Date } & FixingRoute;
    resolved: Fixed;
    // closedTask: the task it was filed to, when Spotlight dismissed it because every pull request of that task closed without a merge.
    dismissed: {
      surfacedAt: Date | null;
      dismissal: PatternDismissal;
      closedTask: TaskId | null;
    };
  }
>;

type SurfacedStage = Extract<PatternStage, { kind: 'surfaced' }>;

const routeIn = (stage: PatternStage): PatternRoute | null =>
  stage.kind === 'filed' || stage.kind === 'fixing' || stage.kind === 'resolved'
    ? stage.route
    : null;

const revertReasonOf = (reason: string | null): string | null => {
  const told = reason?.trim();

  return nonEmpty(told) ? told : null;
};

const WAITING_AFRESH: WaitingForTheTeam = {
  searchClaimedAt: null,
  searchEnd: null,
  searchRefusal: null,
  searchFailedAt: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  cameBackAfter: null,
};

// What a canary of its search's config pull request showed on the station's live tasks, before the pull request merged: the change helped (the pattern went down, no worse than live), hurt, or the canary ended before the pattern clearly went down.
// High confidence only for a verdict on always-valid bounds and the strict margin; a pass on the wider harm margin or at the window end, and inconclusive, are medium. Kept until the pattern goes to another search.
// From unused-removal: no canary could decide at the station's volume, so the merge of a change that only removed skills no run used stands as helped at medium confidence.
export interface PatternCanaryVerdict {
  readonly pullRequest: PullRequestUrl;
  readonly kind: 'helped' | 'hurt' | 'inconclusive';
  readonly confidence: 'high' | 'medium';
  readonly at: Date;
  readonly from: 'canary' | 'unused-removal';
}

// The pattern it is filed with, because their evidence overlaps (the same runs, tasks or failing command), and why in one short line.
export interface PatternLink {
  readonly to: PatternId;
  readonly reason: string;
  readonly at: Date;
}

// A pattern of corrections folded into this one as the same mistake, and why.
export interface PatternMerge {
  readonly summary: string;
  readonly reason: string;
  readonly at: Date;
}

const MAX_LINK_REASON = 200;

const MAX_MERGES_KEPT = 10;

interface PatternFields {
  readonly id: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly key: string;
  readonly summary: string;
  readonly type: PatternType;
  readonly evidence: PatternEvidence;
  readonly stage: PatternStage;
  readonly searchFix: PatternSearchFix | null;
  readonly canaryVerdict: PatternCanaryVerdict | null;
  readonly searchBlock: PatternSearchBlock | null;
  // The config pull request its search opened, while it waits for the team to merge it.
  readonly searchPullRequest: PullRequestUrl | null;
  readonly history: PatternHistory;
  readonly version: number;
  readonly link?: PatternLink | null;
  // The patterns a person unlinked this one from: Spotlight never links them again.
  readonly separatedFrom?: readonly PatternId[];
  readonly merges?: readonly PatternMerge[];
  // The pattern of its link whose station search it went to, when it did not ask for that search itself. Kept after the search ended, so that it follows that search if it looks again.
  readonly searchedWith?: PatternId | null;
  // The station whose search or outside change it follows. Of a search, the one it was asked for at, kept after the search ended or its change merged, wherever its corrections move meanwhile; once it left that search because its corrections are about another station, that station. Of an outside change, the one that took it. Null when it followed neither, or before Spotlight kept it.
  readonly keptSearchStation?: StationId | null;
  // Kept while its search waits on an outside change, once that resolved it, and while it waits for the team after the wait ended, so that the same change does not hold it again.
  readonly outsideChange?: PatternOutsideChange | null;
}

interface PatternPlace {
  readonly id: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
}

const linkReasonFits = (reason: string): boolean =>
  nonEmpty(reason.trim()) && reason.length <= MAX_LINK_REASON;

const tallyOf = (members: readonly PatternMember[]): PatternTally => ({
  seen: members.length,
  tasks: new Set(members.map((each) => each.taskId.value)).size,
});

// A person's correction is the stronger signal, so it ranks a pattern first. An agent's still counts toward surfacing in full: on a line no person reviews, the line's own review station is the only one that corrects.
const MAKER_WEIGHT: Readonly<Record<CorrectionMaker, number>> = {
  person: 1,
  agent: 0.5,
};

const readyBy = (tally: PatternTally, times = 1): boolean =>
  tally.seen >= READY_CORRECTIONS * times && tally.tasks >= READY_TASKS;

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

const inconsistent = (reason: string): InconsistentStateError =>
  new InconsistentStateError('pattern', reason);

const SETTLED_BY_REVIEW: Readonly<
  Record<UsageSettling['kind'], boolean | null>
> = {
  waiting: false,
  over: false,
  reviewing: true,
  kept: true,
  under: null,
  incomparable: null,
};

const settlesByReview = (detector: UsageDetector): boolean =>
  USAGE_DETECTOR_RULES[detector].settle.kind === 'review';

const TEAM_ROUTE: Extract<PatternRoute, { kind: 'team' }> = { kind: 'team' };

const ROUTES_OF_ONE_TYPE = [
  'team',
  'memory-change',
] as const satisfies readonly PatternFilingKind[];

const changesItsMemory = (
  route: PatternRoute,
  evidence: PatternEvidence,
): boolean =>
  route.kind !== 'memory-change' ||
  (evidence.source === 'usage' &&
    route.revisionId === evidence.finding.subject &&
    nonEmpty(route.retirementId.trim()));

const routeFits = (route: PatternRoute, filesTo: PatternFilingKind): boolean =>
  ROUTES_OF_ONE_TYPE.every(
    (kind) => (route.kind === kind) === (filesTo === kind),
  );

// Filed to a station search whose config change has not merged: nothing has changed the station yet, so it is fixing since no time.
const awaitsChangeIn = (stage: PatternStage): boolean =>
  stage.kind === 'fixing' &&
  stage.route.kind === 'search' &&
  stage.fixingSince === null;

// Waiting on, or resolved by, a station config change that its searches did not merge.
const settlesOnOutsideChange = (
  fields: Pick<PatternFields, 'stage' | 'searchFix' | 'type'>,
): boolean => {
  const { stage } = fields;

  return (
    fields.type === 'station' &&
    fields.searchFix === null &&
    (stage.kind === 'fixing' || stage.kind === 'resolved') &&
    stage.route.kind === 'search' &&
    stage.fixingSince !== null
  );
};

// A cause the agent of its task found stays with the pattern: the runs never show it.
const handBackCauseOf = (finding: UsageFinding): ConfigCause | null =>
  finding.configCause?.kind === 'hand-back' ? finding.configCause : null;

const ensureMeetsItsRule = (finding: UsageFinding): void => {
  const { evidence } = USAGE_DETECTOR_RULES[finding.detector];

  if (finding.runs < evidence.runs || finding.tasks < evidence.tasks) {
    throw new InvalidPatternError(
      `is found by a ${finding.detector} only on ${evidence.runs} runs of ${evidence.tasks} tasks`,
    );
  }
};

const ensureConsistentEvidence = (fields: PatternFields): void => {
  const { evidence } = fields;

  if (evidence.source === 'corrections') {
    if (evidence.members.length === 0) {
      throw inconsistent('comes from corrections and has none');
    }

    if (!isCorrectionPatternType(fields.type)) {
      throw inconsistent(
        `comes from corrections and is about ${fields.type}, which only the runs show`,
      );
    }

    return;
  }

  const { finding } = evidence;

  const rule = USAGE_DETECTOR_RULES[evidence.detector];

  // A pattern keeps the type it was given while a route holds it, even once its evidence is classified otherwise.
  if (!usagePatternTypesOf(evidence.detector).includes(fields.type)) {
    throw inconsistent(
      `is about ${fields.type}, and its detector finds patterns about ${rule.type}`,
    );
  }

  if (!finding.stationId.equals(evidence.stationId)) {
    throw inconsistent('has a finding of another station');
  }

  if (finding.key !== fields.key || finding.summary !== fields.summary) {
    throw inconsistent('has a key or summary its finding does not give');
  }

  if (
    (fields.stage.kind === 'fixing' && rule.settle.kind !== 'review') !==
    (evidence.settling !== null)
  ) {
    throw inconsistent(
      'counts runs settling without being fixed or while it settles by a review, or the other way round',
    );
  }

  if (evidence.settling && !counted(evidence.settling.runs)) {
    throw inconsistent('counts a negative or broken number of runs settling');
  }

  const byTime = rule.settle.kind === 'time';

  if (
    evidence.settling &&
    (evidence.settling.waitingFor === 'window-end') !== byTime
  ) {
    throw inconsistent('waits for what its settle window does not give');
  }

  if (evidence.settling && (evidence.settling.tasks === null) === byTime) {
    throw inconsistent(
      'counts the tasks settling exactly when it settles over a time window',
    );
  }

  if (
    evidence.settling &&
    evidence.settling.tasks !== null &&
    (!counted(evidence.settling.tasks) ||
      evidence.settling.tasks > evidence.settling.runs)
  ) {
    throw inconsistent('counts a broken number of tasks settling');
  }
};

const startedSettling = (finding: UsageFinding): UsageSettlingProgress => {
  if (USAGE_DETECTOR_RULES[finding.detector].settle.kind === 'time') {
    return { runs: 0, tasks: 0, waitingFor: 'window-end' };
  }

  return {
    runs: 0,
    tasks: null,
    waitingFor:
      finding.agentFingerprint === null ? 'time' : 'runs-on-new-config',
  };
};

const routeKindOf = (
  type: PatternType,
  evidence: PatternEvidence,
): PatternFilingKind => {
  const source: PatternSource = evidence.source;

  switch (type) {
    case 'codebase':
      return 'task';
    case 'station':
      return 'search';
    case 'process':
      return source === 'usage' ? 'team' : 'memory';
    case 'memory':
      return evidence.source === 'usage'
        ? memoryRouteOf(evidence.detector)
        : 'memory-change';
  }
};

const sameProgress = (
  a: UsageSettlingProgress | null,
  b: UsageSettlingProgress,
): boolean =>
  a?.runs === b.runs && a.tasks === b.tasks && a.waitingFor === b.waitingFor;

const settlingKept = (fields: PatternFields): PatternEvidence => {
  const { evidence } = fields;

  if (evidence.source === 'corrections') {
    return evidence;
  }

  if (fields.stage.kind !== 'fixing' || settlesByReview(evidence.detector)) {
    return evidence.settling === null
      ? evidence
      : { ...evidence, settling: null };
  }

  return evidence.settling === null
    ? { ...evidence, settling: startedSettling(evidence.finding) }
    : evidence;
};

export class Pattern extends EventRecorder {
  private constructor(
    private readonly s: PatternFields,
    readonly isWithdrawn = false,
  ) {
    super();
  }

  static ofCorrection(
    input: PatternPlace & {
      key: string;
      summary: string;
      type: CorrectionPatternType;
      concerns?: PatternConcern;
      member: PatternMember;
      surfaces: boolean;
    },
  ): Pattern {
    const watching = Pattern.watching(input, {
      key: input.key,
      summary: input.summary,
      type: input.type,
      evidence: {
        source: 'corrections',
        members: [input.member],
        historyCheck: null,
        concerns: input.concerns ?? 'change',
      },
    });

    return watching.surfacedWhenReady(input.member.at, input.surfaces);
  }

  static ofFinding(
    input: PatternPlace & {
      finding: UsageFinding;
      now: Date;
      surfaces: boolean;
    },
  ): Pattern {
    const { finding } = input;
    ensureMeetsItsRule(finding);
    const watching = Pattern.watching(input, {
      key: finding.key,
      summary: finding.summary,
      type: usagePatternTypeOf(finding),
      evidence: {
        source: 'usage',
        detector: finding.detector,
        stationId: finding.stationId,
        finding,
        settling: null,
      },
    });

    return input.surfaces ? watching.surfaced('surface', input.now) : watching;
  }

  private static watching(
    place: PatternPlace,
    about: Pick<PatternFields, 'key' | 'summary' | 'type' | 'evidence'>,
  ): Pattern {
    return new Pattern({
      id: place.id,
      workspaceId: place.workspaceId,
      teamId: place.teamId,
      lineId: place.lineId,
      ...about,
      stage: { kind: 'watching' },
      searchFix: null,
      canaryVerdict: null,
      searchBlock: null,
      searchPullRequest: null,
      history: NO_HISTORY,
      version: 0,
    });
  }

  static rehydrate(fields: PatternFields): Pattern {
    if (fields.version < 0) {
      throw inconsistent('has a negative version');
    }

    ensureConsistentEvidence(fields);

    const { history, stage } = fields;
    const route = routeIn(stage);

    if (
      [history.filed, history.merged, history.closed, history.dismissed].some(
        (each) => !Number.isInteger(each) || each < 0,
      ) ||
      history.merged + history.closed > history.filed
    ) {
      throw inconsistent(
        'has a negative history or more fixes ended than filed',
      );
    }

    const searches = fields.type === 'station' || !!fields.searchedWith;

    if (fields.searchedWith?.equals(fields.id)) {
      throw inconsistent('went to a station search with itself');
    }

    if (stage.kind === 'surfaced' && stage.searchEnd !== null && !searches) {
      throw inconsistent(
        'keeps how its station search ended while it does not wait for the team, or neither is about a station config nor went to a search of its link',
      );
    }

    if (
      stage.kind === 'surfaced' &&
      stage.searchRefusal !== null &&
      fields.type !== 'station'
    ) {
      throw inconsistent(
        'keeps why a station refused its search while it does not wait for the team, or is not about a station config',
      );
    }

    const fix =
      stage.kind === 'fixing' || stage.kind === 'surfaced'
        ? stage.configFix
        : null;

    if (
      fix !== null &&
      fix.unappliedAt !== null &&
      fix.unappliedAt.getTime() < fix.mergedAt.getTime()
    ) {
      throw inconsistent('marks a config fix unapplied before it merged');
    }

    if (
      stage.kind === 'surfaced' &&
      stage.fixRevert !== null &&
      (!['task', 'search'].includes(
        routeKindOf(fields.type, fields.evidence),
      ) ||
        (stage.fixRevert.by === null && stage.fixRevert.fix === null))
    ) {
      throw inconsistent(
        'keeps how its fix was reverted while it does not wait for the team, or does not go to a task or a search, or names neither the revert nor the fix',
      );
    }

    const searchFix = fields.searchFix;

    if (
      searchFix !== null &&
      (!searches ||
        (searchFix.verdict !== null &&
          searchFix.verdict.at.getTime() < searchFix.mergedAt.getTime()))
    ) {
      throw inconsistent(
        'keeps a merged config change of its search while it is not about a station config, or judged it before it merged',
      );
    }

    const outside = fields.outsideChange ?? null;

    if (
      stage.kind === 'fixing' &&
      stage.route.kind === 'search' &&
      (searchFix === null && outside === null) !== (stage.fixingSince === null)
    ) {
      throw inconsistent(
        'is fixed since a time when, and only when, the config change of its search merged or an outside change went live',
      );
    }

    if (
      outside !== null &&
      !settlesOnOutsideChange(fields) &&
      !(fields.type === 'station' && stage.kind === 'surfaced')
    ) {
      throw inconsistent(
        'keeps an outside change only while it waits on it, once it resolved it, or while it waits for the team after the wait, about a station config',
      );
    }

    if (
      outside !== null &&
      outside.until.getTime() <= outside.liveSince.getTime()
    ) {
      throw inconsistent(
        'waits on an outside change until a time after it went live',
      );
    }

    if (
      fix !== null &&
      (fix.files?.length === 0 || fix.unappliedParts?.length === 0)
    ) {
      throw inconsistent(
        'keeps a config fix without the files it changed, or names the parts the runs did not take without its files',
      );
    }

    if (
      stage.kind === 'dismissed' &&
      stage.closedTask !== null &&
      (stage.dismissal.by !== null ||
        stage.surfacedAt === null ||
        routeKindOf(fields.type, fields.evidence) !== 'task')
    ) {
      throw inconsistent(
        'keeps a task whose pull requests closed while a person dismissed it, before it surfaced, or while it does not go to a task',
      );
    }

    if (
      route !== null &&
      !routeFits(route, routeKindOf(fields.type, fields.evidence))
    ) {
      throw inconsistent(
        'went somewhere other than its type and evidence file it to: a task, a search, a memory, a memory change or the team',
      );
    }

    if (route && !changesItsMemory(route, fields.evidence)) {
      throw inconsistent('went to a change of another memory than its own');
    }

    if (
      fields.link &&
      (fields.link.to.equals(fields.id) || !linkReasonFits(fields.link.reason))
    ) {
      throw inconsistent(
        'is linked to itself, or without a short reason why it is linked',
      );
    }

    return new Pattern(fields);
  }

  get id(): PatternId {
    return this.s.id;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get lineId(): LineId {
    return this.s.lineId;
  }

  get key(): string {
    return this.s.key;
  }

  get summary(): string {
    return this.s.summary;
  }

  get type(): PatternType {
    return this.s.type;
  }

  // What its mistake is in: a pattern found in usage is always about the change.
  get concerns(): PatternConcern {
    return this.s.evidence.source === 'corrections'
      ? (this.s.evidence.concerns ?? 'change')
      : 'change';
  }

  get evidence(): PatternEvidence {
    return this.s.evidence;
  }

  get source(): PatternSource {
    return this.s.evidence.source;
  }

  get members(): readonly PatternMember[] {
    return this.s.evidence.source === 'corrections'
      ? this.s.evidence.members
      : [];
  }

  membersAsOf(at: Date): readonly PatternMember[] {
    return this.members.filter((each) => each.at <= at);
  }

  get historyCheck(): HistoryCheck | null {
    return this.s.evidence.source === 'corrections'
      ? this.s.evidence.historyCheck
      : null;
  }

  get stage(): PatternStage {
    return this.s.stage;
  }

  get state(): PatternState {
    return this.s.stage.kind;
  }

  get route(): PatternRoute | null {
    return routeIn(this.s.stage);
  }

  get surfacedAt(): Date | null {
    const { stage } = this.s;

    return stage.kind === 'watching' ? null : stage.surfacedAt;
  }

  get fixingSince(): Date | null {
    const { stage } = this.s;

    return stage.kind === 'fixing' || stage.kind === 'resolved'
      ? stage.fixingSince
      : null;
  }

  get searchClaimedAt(): Date | null {
    return this.waitingForTheTeam?.searchClaimedAt ?? null;
  }

  get searchEnd(): PatternSearchEnd | null {
    return this.waitingForTheTeam?.searchEnd ?? null;
  }

  get configFix(): PatternConfigFix | null {
    const { stage } = this.s;

    return stage.kind === 'fixing' || stage.kind === 'surfaced'
      ? stage.configFix
      : null;
  }

  get searchFix(): PatternSearchFix | null {
    return this.s.searchFix;
  }

  // On Spotlight's clock, from when the runs of its search's config change, or of its outside change, count, for its settling and for the verdict on the change: once the station took it. None while awaitsTake, or with takeUnknown. An early worse verdict also counts the runs of the correction lag before, whose corrections may come after.
  get fixRunsSince(): Date | null {
    const fix = this.s.searchFix;
    const outside = this.outsideFix;

    if (outside !== null) {
      return outside.liveSince;
    }

    return fix !== null && nonEmpty(fix.fingerprint)
      ? (fix.takenAt ?? this.liveBeforeTakesKept)
      : null;
  }

  // A pattern that resolved, or whose change was judged, before Spotlight kept takes goes on counting from what it knew then.
  private get liveBeforeTakesKept(): Date | null {
    const fix = this.s.searchFix;

    return fix !== null &&
      ((fix.verdict !== null && fix.verdict.take !== 'not-seen') ||
        this.state === 'resolved')
      ? fix.liveSince
      : null;
  }

  // Its search's change merged, but Spotlight has not seen the station take it: no run or correction says yet whether it helped.
  get awaitsTake(): boolean {
    const fix = this.s.searchFix;

    return (
      fix !== null && nonEmpty(fix.fingerprint) && this.fixRunsSince === null
    );
  }

  // Its search's change merged, but Spotlight did not keep which config it proposed, so it cannot tell when the station takes it.
  get takeUnknown(): boolean {
    const fix = this.s.searchFix;

    return fix !== null && !nonEmpty(fix.fingerprint);
  }

  // Whether Spotlight saw its station take the change before then, so that there is something to compare.
  takeBy(ends: Date): 'seen' | NonNullable<ChangeVerdict['take']> {
    const since = this.fixRunsSince;

    if (this.takeUnknown) {
      return 'not-known';
    }

    return since !== null && since.getTime() < ends.getTime()
      ? 'seen'
      : 'not-seen';
  }

  // The time to see its station take the change ended without it: it stays fixing only while the station runs nothing.
  get missedItsTake(): boolean {
    return (
      this.state === 'fixing' &&
      this.awaitsTake &&
      this.s.searchFix?.verdict?.take === 'not-seen'
    );
  }

  // The station config its search's change replaced: none of its runs count for the change.
  get fixBasedOn(): string | null {
    return this.s.searchFix?.basedOn ?? null;
  }

  // The run config an outside change replaced: none of its runs count for the change, while a judge-only change leaves it as it was.
  get fixBasedOnRunConfig(): string | null {
    return this.outsideFix?.basedOn ?? null;
  }

  // Its fix is the merged config change of its search, or an outside change: the fix shows only on runs of another station config than the one it was found on, however long ago the change merged (R11-P3-50).
  get fixedByConfigChange(): boolean {
    return (
      this.route?.kind === 'search' &&
      this.fixingSince !== null &&
      (this.s.searchFix !== null || this.outsideFix !== null)
    );
  }

  // The outside change its search waits on, or that resolved it.
  get outsideFix(): PatternOutsideChange | null {
    return settlesOnOutsideChange(this.s)
      ? (this.s.outsideChange ?? null)
      : null;
  }

  // As kept, also once the wait ended without it.
  get outsideChange(): PatternOutsideChange | null {
    return this.s.outsideChange ?? null;
  }

  // Its search waits on an outside change.
  get waitsOnOutsideChange(): boolean {
    return this.state === 'fixing' && this.outsideFix !== null;
  }

  // It waits for the team or its own search at its station, and an outside change there may fix it: a station pattern no search is being asked for yet. After a revert the team decides, as the live config may be the one it was found on. One that keeps its own search's merged change, as when it opened again on the runs after it, follows that change: its search goes again, whatever replays knows of the pull request.
  get takesOutsideChange(): boolean {
    return (
      this.s.type === 'station' &&
      this.state === 'surfaced' &&
      this.searchClaimedAt === null &&
      this.fixRevert === null &&
      this.s.searchFix === null
    );
  }

  // Its search's merged change that made it worse and nothing undid yet: undone first by a revert pull request, before the pattern is searched again (R11-P3-45).
  get worseChange(): PullRequestUrl | null {
    const fix = this.s.searchFix;

    return fix?.verdict?.kind === 'worse' ? fix.pullRequest : null;
  }

  get verdictDue(): PatternVerdictDue | null {
    const fix = this.s.searchFix;

    if (
      fix === null ||
      fix.verdict !== null ||
      (this.state !== 'fixing' && this.state !== 'resolved')
    ) {
      return null;
    }

    const vouched = this.s.canaryVerdict;

    return {
      fix,
      by: new Date(fix.mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS),
      vouchedBy:
        vouched?.pullRequest.equals(fix.pullRequest) === true
          ? vouched.from
          : null,
    };
  }

  get canaryVerdict(): PatternCanaryVerdict | null {
    return this.s.canaryVerdict;
  }

  get searchBlock(): PatternSearchBlock | null {
    return this.s.searchBlock;
  }

  get searchPullRequest(): PullRequestUrl | null {
    return this.s.searchPullRequest;
  }

  // Its search's change merged without a canary, as one that only removed skills no run used.
  get fixRemovedUnusedSkills(): boolean {
    const fix = this.s.searchFix;
    const vouched = this.s.canaryVerdict;

    return (
      fix !== null &&
      vouched?.from === 'unused-removal' &&
      vouched.pullRequest.equals(fix.pullRequest)
    );
  }

  // What its change's windows count: runs that showed it, at most one a run, for a usage pattern or a station-harm watch; else its corrections, several of which one run may add.
  get recurrenceBasis(): RecurrenceBasis {
    return this.watchesStationHarm || this.s.evidence.source === 'usage'
      ? 'runs'
      : 'recurrences';
  }

  // Its search's change merged, and Spotlight cannot count the pattern on each run after it, as a removed skill no run can miss: the change is watched for harm on the station's corrected runs instead.
  get watchesStationHarm(): boolean {
    return (
      this.s.searchFix !== null &&
      (this.fixRemovedUnusedSkills || !patternSignalOf(this).observable)
    );
  }

  // It went to a station search whose config change has not merged yet.
  get awaitsConfigChange(): boolean {
    return awaitsChangeIn(this.s.stage);
  }

  get fixProofs(): readonly PatternFixProof[] {
    const { stage } = this.s;

    return 'fixProofs' in stage ? stage.fixProofs : [];
  }

  // The fix merged and changed the station config, and Spotlight has not yet seen whether the runs of the station took it.
  get checksConfigFix(): boolean {
    return this.s.stage.kind === 'fixing' && this.s.stage.configFix !== null;
  }

  get fixRevert(): PatternFixRevert | null {
    return this.waitingForTheTeam?.fixRevert ?? null;
  }

  // A line that files patterns itself files this one while it waits for the team, unless a person reverted its last fix: then the team decides.
  get filesAutomatically(): boolean {
    return (
      this.s.type === 'codebase' &&
      this.state === 'surfaced' &&
      this.fixRevert === null &&
      this.handBack === null &&
      !this.leftWithItsChange
    );
  }

  // It went back to the team because its search's merged change was not seen taken in time.
  private get leftWithItsChange(): boolean {
    const waitsFor = this.searchEnd?.waitsFor;

    return waitsFor === 'apply' || waitsFor === 'applied';
  }

  // A line that searches by itself asks a station search for this one while it waits for the team, unless a search for it already ended with a verdict: then the team decides, unless afterVerdict (see searchAgainOf). A search stopped without one, and a station that refused, are asked again once a while passed.
  searchesAutomatically(now: Date, afterVerdict = false): boolean {
    const refusal = this.searchRefusal;
    const end = this.searchEnd;

    return (
      this.s.type === 'station' &&
      this.state === 'surfaced' &&
      // A search that found no replay can prove a fix leaves it to one that proposes a change for a canary; one stopped without a verdict, to another a day later.
      (end === null ||
        end.waitsFor === 'canary' ||
        (end.waitsFor === 'team' && afterVerdict) ||
        (end.waitsFor === 'retry' &&
          now.getTime() - end.at.getTime() >= SEARCH_RESTARTED_AFTER_MS)) &&
      this.fixRevert === null &&
      (refusal === null || refusalWaitedOut(refusal, now))
    );
  }

  // It waits for a station search it went to, until its change merges, or for one it is being filed to.
  waitsForSearch(now: Date): boolean {
    return this.awaitsConfigChange || this.filingBlock(now) === 'search-asked';
  }

  // Its last ask for a search was cut off, by a stop or a crash: the claim lapsed, and an ask that ends any other way clears it.
  searchAskCutOff(now: Date): boolean {
    return this.searchClaimedAt !== null && !this.waitsForSearch(now);
  }

  get handBack(): PatternHandBack | null {
    return this.waitingForTheTeam?.handBack ?? null;
  }

  get cameBackAfter(): TaskId | null {
    return this.waitingForTheTeam?.cameBackAfter ?? null;
  }

  get searchRefusal(): PatternSearchRefusal | null {
    return this.waitingForTheTeam?.searchRefusal ?? null;
  }

  get searchFailedAt(): Date | null {
    return this.waitingForTheTeam?.searchFailedAt ?? null;
  }

  // Its inbox notice stays open while it waits for the team, while its search waits on an outside change, or while it settles by how the team works.
  get keepsNoticeOpen(): boolean {
    return (
      this.state === 'surfaced' ||
      this.waitsOnOutsideChange ||
      (this.state === 'fixing' && this.route?.kind === 'team')
    );
  }

  get dismissal(): PatternDismissal | null {
    return this.s.stage.kind === 'dismissed' ? this.s.stage.dismissal : null;
  }

  // The task whose pull requests all closed, for which Spotlight dismissed it: one of them can still merge, reopened or as a second one. It is not filed there, so it holds no slot and goes nowhere meanwhile.
  get closedTask(): TaskId | null {
    return this.s.stage.kind === 'dismissed' ? this.s.stage.closedTask : null;
  }

  get history(): PatternHistory {
    return this.s.history;
  }

  get version(): number {
    return this.s.version;
  }

  get link(): PatternLink | null {
    return this.s.link ?? null;
  }

  get separatedFrom(): readonly PatternId[] {
    return this.s.separatedFrom ?? [];
  }

  get merges(): readonly PatternMerge[] {
    return this.s.merges ?? [];
  }

  // The pattern of its link whose station search it went to, or null when it asked for its search itself.
  get searchedWith(): PatternId | null {
    return this.s.searchedWith ?? null;
  }

  // The pattern whose ask the station search it went to answers: its own, or that of the pattern of its link that asked for it.
  get searchAsk(): PatternId {
    return this.s.searchedWith ?? this.s.id;
  }

  // It asked for a station search that has not changed the config yet, which the others of its link may join.
  get leadsSearch(): boolean {
    return (
      this.s.type === 'station' &&
      this.awaitsConfigChange &&
      this.searchedWith === null
    );
  }

  // Whether a person unlinked the two, so that Spotlight never links them again.
  separatedBy(other: Pattern): boolean {
    return (
      this.separatedFrom.some((each) => each.equals(other.id)) ||
      other.separatedFrom.some((each) => each.equals(this.s.id))
    );
  }

  // Linked to another pattern of its line whose evidence overlaps, so that the two are filed once, together. Each keeps its own state and settles by its own rule.
  linkedTo(lead: Pattern, reason: string, now: Date): Pattern {
    if (
      lead.id.equals(this.s.id) ||
      !lead.lineId.equals(this.s.lineId) ||
      this.separatedBy(lead)
    ) {
      throw new InvalidPatternError(
        'is linked only to another pattern of its line that a person did not unlink it from',
      );
    }

    if (!linkReasonFits(reason)) {
      throw new InvalidPatternError(
        `is linked with a reason of at most ${MAX_LINK_REASON} characters`,
      );
    }

    const link = this.link;

    if (link && link.to.equals(lead.id) && link.reason === reason) {
      return this;
    }

    return this.with({ link: { to: lead.id, reason, at: now } });
  }

  // Its evidence no longer overlaps that of the pattern it was linked to.
  unlinked(): Pattern {
    return this.link === null ? this : this.with({ link: null });
  }

  // A person unlinked it from these patterns: it is filed on its own from now on, and never linked to them again. A task it was already filed to keeps it.
  separated(from: readonly Pattern[]): Pattern {
    const added = from
      .map((each) => each.id)
      .filter(
        (id) =>
          !id.equals(this.s.id) &&
          !this.separatedFrom.some((each) => each.equals(id)),
      );

    if (this.link === null && added.length === 0) {
      return this;
    }

    return this.with({
      link: null,
      separatedFrom: [...this.separatedFrom, ...added],
    });
  }

  get tally(): PatternTally {
    const { evidence } = this.s;

    return evidence.source === 'corrections'
      ? tallyOf(evidence.members)
      : { seen: evidence.finding.runs, tasks: evidence.finding.tasks };
  }

  get lastSeenAt(): Date {
    const { evidence } = this.s;

    return evidence.source === 'corrections'
      ? new Date(Math.max(...evidence.members.map((each) => each.at.getTime())))
      : evidence.finding.to;
  }

  get filesTo(): PatternFilingKind {
    return routeKindOf(this.s.type, this.s.evidence);
  }

  get fixedIn(): TaskId | null {
    const { route } = this;

    return route?.kind === 'task' ? route.taskId : null;
  }

  get stations(): readonly StationId[] {
    const { evidence } = this.s;

    if (evidence.source === 'usage') {
      return [evidence.stationId];
    }

    const counts = new Map<string, { id: StationId; count: number }>();

    for (const member of evidence.members) {
      const seen = counts.get(member.stationId.value);
      counts.set(member.stationId.value, {
        id: member.stationId,
        count: (seen?.count ?? 0) + 1,
      });
    }

    return [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .map((each) => each.id);
  }

  // The station that made most of its mistakes: where a new search or a task finds them.
  get mainStation(): StationId {
    return this.stations[0];
  }

  get keptSearchStation(): StationId | null {
    return this.s.keptSearchStation ?? null;
  }

  // The station whose search or outside change it follows or last followed, else the one that made most of its mistakes.
  get searchedStation(): StationId {
    return this.keptSearchStation ?? this.mainStation;
  }

  // The station a search for it runs at now, or else would be asked for at.
  get stationToSearch(): StationId {
    return this.awaitsConfigChange || this.searchClaimedAt !== null
      ? this.searchedStation
      : this.mainStation;
  }

  // The station whose config its fix changed.
  get fixedStation(): StationId {
    return this.route?.kind === 'search'
      ? this.searchedStation
      : this.mainStation;
  }

  // It follows a search, or keeps the merged change of one, whose station Spotlight did not keep, or lost when an ask was cut off. An end that does not say what the search compared on may be one of the pattern itself, whose corrections moved to another station: it left that search.
  get missesSearchStation(): boolean {
    return (
      this.keptSearchStation === null &&
      (this.awaitsConfigChange ||
        this.s.searchFix !== null ||
        (this.searchEnd !== null && this.searchEnd.comparedOn !== null))
    );
  }

  searchFoundAt(station: StationId): Pattern {
    return this.missesSearchStation
      ? this.with({ keptSearchStation: station })
      : this;
  }

  // Whether the team's pages list it: every pattern except one that watches. A memory
  // pattern that a review holds goes back to watching, and leaves the list.
  get isListed(): boolean {
    return this.state !== 'watching';
  }

  get holdsSlot(): boolean {
    return this.state === 'filed';
  }

  recentTally(now: Date): PatternTally {
    return this.s.evidence.source === 'corrections'
      ? tallyOf(this.recentMembers(now))
      : this.tally;
  }

  private recentMembers(now: Date): readonly PatternMember[] {
    return this.members.filter(
      (each) => now.getTime() - each.at.getTime() <= READY_WITHIN_MS,
    );
  }

  rank(now: Date): number {
    const { evidence } = this.s;

    if (evidence.source === 'usage') {
      return (
        evidence.finding.measure.value / evidence.finding.measure.threshold
      );
    }

    const recent = this.recentMembers(now);
    const weighed = recent.reduce(
      (sum, each) => sum + MAKER_WEIGHT[each.by],
      0,
    );

    return (
      (weighed / READY_CORRECTIONS) * (tallyOf(recent).tasks / READY_TASKS)
    );
  }

  has(correctionId: CorrectionId): boolean {
    return this.members.some((each) => each.correctionId.equals(correctionId));
  }

  joined(member: PatternMember, surfaces: boolean): Pattern {
    const evidence = this.correctionEvidence('joins only corrections');

    if (this.has(member.correctionId)) {
      return this;
    }

    const joined = this.with({
      evidence: { ...evidence, members: [...evidence.members, member] },
    });

    switch (this.state) {
      case 'watching':
        return joined.surfacedWhenReady(member.at, surfaces);
      case 'surfaced':
      case 'filed':
        return joined;
      case 'fixing':
      case 'resolved':
        return this.reopensOn(member) ? joined.reopened(member.at) : joined;
      case 'dismissed':
        return this.isRevertOfItsFix(member)
          ? joined
          : joined.comebackWhenDue(member.at, surfaces);
    }
  }

  get absorbable(): boolean {
    return (
      this.s.evidence.source === 'corrections' &&
      (this.state === 'watching' ||
        (this.state === 'surfaced' && this.searchClaimedAt === null))
    );
  }

  absorbed(
    other: Pattern,
    now: Date,
    surfaces: boolean,
    reason: string | null = null,
  ): Pattern {
    const evidence = this.correctionEvidence(
      'takes in another pattern only when it comes from corrections',
    );

    if (
      other.id.equals(this.s.id) ||
      !other.lineId.equals(this.s.lineId) ||
      !other.absorbable
    ) {
      throw new InvalidPatternError(
        'takes in only another pattern of corrections on its line that is still watching, or waits for the team without a search',
      );
    }

    const added = other.members
      .filter((each) => !this.has(each.correctionId))
      .sort((a, b) => a.at.getTime() - b.at.getTime());

    if (added.length === 0) {
      return this;
    }

    const merge: PatternMerge = {
      summary: other.summary,
      reason:
        reason !== null && linkReasonFits(reason.trim())
          ? reason.trim()
          : 'The same mistake',
      at: now,
    };
    const joined = this.with({
      evidence: { ...evidence, members: [...evidence.members, ...added] },
      merges: [...this.merges, merge].slice(-MAX_MERGES_KEPT),
    });

    switch (this.state) {
      case 'watching':
        return joined.surfacedWhenReady(now, surfaces);
      case 'surfaced':
      case 'filed':
        return joined;
      case 'fixing':
      case 'resolved':
        return added.some((each) => this.reopensOn(each))
          ? joined.reopened(now)
          : joined;
      case 'dismissed':
        return added.every((each) => this.isRevertOfItsFix(each))
          ? joined
          : joined.comebackWhenDue(now, surfaces);
    }
  }

  measured(
    finding: UsageFinding | null,
    now: Date,
    surfaces: boolean,
  ): Pattern {
    const evidence = this.usageEvidence('is measured only from usage');

    if (!finding) {
      return this.state === 'watching' &&
        now.getTime() - evidence.finding.to.getTime() >= WITHDRAWN_UNSEEN_MS
        ? this.withdrawn(now)
        : this.settlingWhenTheTeamWorks();
    }

    if (finding.key !== this.s.key) {
      throw new InvalidPatternError(
        'is measured only by the detector and station that found it',
      );
    }

    ensureMeetsItsRule(finding);

    switch (this.state) {
      case 'watching':
        return surfaces
          ? this.foundAgain(finding).surfaced('surface', now)
          : this.foundAgain(finding);
      case 'surfaced':
        return this.foundAgain(finding).settlingWhenTheTeamWorks();
      case 'filed':
        return this.foundAgain(finding);
      case 'fixing':
        return this;
      case 'resolved':
        return this.measuresAfterFix(finding) && !this.holdsForVerdict
          ? this.foundAgain(finding).reopened(now)
          : this;
      case 'dismissed':
        return surfaces && this.comesBack(finding, now)
          ? this.keptTaskLeft().foundAgain(finding).surfaced('comeBack', now)
          : this.foundAgain(finding);
    }
  }

  heldBy(hold: MemoryHold, now: Date): Pattern {
    this.usageEvidence('is held by a memory review only when found in usage');

    if (this.s.type !== 'memory') {
      throw new InvalidPatternError(
        'is held by a memory review only when it is about a memory',
      );
    }

    const { stage } = this.s;

    switch (hold.kind) {
      case 'none':
        return this;
      case 'reviewing': {
        if (!PATTERN_LIFECYCLE.can('hold', stage.kind)) {
          return this;
        }

        const held = this.with({
          stage: { kind: PATTERN_LIFECYCLE.next('hold', stage.kind) },
        });
        held.record(new PatternSettled(this.s.id, this.s.teamId, 'held', now));
        return held;
      }
      case 'kept':
        if (stage.kind === 'watching' || stage.kind === 'surfaced') {
          return this.dismissedAt('keep', null, now, hold.until);
        }

        return stage.kind === 'dismissed' &&
          stage.dismissal.until.getTime() < hold.until.getTime()
          ? this.with({
              stage: {
                ...stage,
                dismissal: {
                  by: stage.dismissal.by,
                  at: now,
                  until: hold.until,
                  reason: stage.dismissal.reason,
                },
              },
            })
          : this;
    }
  }

  removedFromStation(now: Date): Pattern {
    this.usageEvidence('is removed from its station only when found in usage');

    return this.state === 'watching' ||
      (this.state === 'surfaced' && this.waitingBlock(now) !== 'search-asked')
      ? this.withdrawn(now)
      : this;
  }

  // configTookEffectAt: when the first run on its search's config change began; null while none did.
  settledBy(
    settling: UsageSettling,
    now: Date,
    configTookEffectAt: Date | null = null,
  ): Pattern {
    const evidence = this.usageEvidence(
      'settles by its measure only from usage',
    );

    const { stage } = this.s;

    if (stage.kind !== 'fixing') {
      throw new InvalidPatternError(
        `settles by its measure only while fixing, and this one is ${stage.kind}`,
      );
    }

    const byReview = SETTLED_BY_REVIEW[settling.kind];

    if (byReview !== null && byReview !== settlesByReview(evidence.detector)) {
      throw new InvalidPatternError(
        `settles by ${USAGE_DETECTOR_RULES[evidence.detector].settle.kind}, and is ${settling.kind} only when it settles ${byReview ? 'by a review' : 'over runs or time'}`,
      );
    }

    // Its runs since the merge are not runs on its fix while the station did not take it.
    if (this.fixedByConfigChange && this.awaitsTake) {
      return this;
    }

    // An outside change resolves it only on a measure over runs on it: an end of time or of comparable runs lets its own search go ahead when the wait ends.
    if (
      this.outsideFix !== null &&
      (settling.kind === 'incomparable' ||
        (settling.kind === 'under' &&
          USAGE_DETECTOR_RULES[evidence.detector].settle.kind !== 'runs'))
    ) {
      return this;
    }

    switch (settling.kind) {
      case 'reviewing':
        return this;
      case 'waiting': {
        if (sameProgress(evidence.settling, settling.progress)) {
          return this;
        }

        const settled = { ...evidence, settling: settling.progress };
        ensureConsistentEvidence({ ...this.s, evidence: settled });
        return this.with({ evidence: settled });
      }
      case 'under':
        return this.resolved(stage, now);
      case 'incomparable':
        return this.withdrawn(now);
      case 'kept':
        return this.dismissedAt('keep', null, now, settling.until);
      case 'over':
        ensureMeetsItsRule(settling.finding);

        if (
          !this.measuresOnItsFix(
            evidence.finding,
            settling.finding,
            configTookEffectAt,
          )
        ) {
          throw new InvalidPatternError(
            'opens again by its measure only on runs after its fix',
          );
        }

        return this.holdsForVerdict
          ? this
          : this.foundAgain(settling.finding).reopened(now);
    }
  }

  filingBlock(now: Date): PatternFilingBlock | null {
    if (this.filesTo === 'team') {
      return 'not-waiting';
    }

    return this.bringsForward ? null : this.waitingBlock(now);
  }

  private get bringsForward(): boolean {
    return (
      this.state === 'watching' && this.s.evidence.source === 'corrections'
    );
  }

  private waitingBlock(now: Date): PatternFilingBlock | null {
    const { stage } = this.s;

    if (stage.kind !== 'surfaced') {
      return 'not-waiting';
    }

    return stage.searchClaimedAt &&
      now.getTime() - stage.searchClaimedAt.getTime() < SEARCH_CLAIM_MS
      ? 'search-asked'
      : null;
  }

  ensureFileable(now: Date): void {
    this.fileable(now);
  }

  private fileable(now: Date): SurfacedStage {
    const { stage } = this.s;

    if (this.filesTo === 'team') {
      throw teamPatternUnfiled();
    }

    if (this.bringsForward) {
      return {
        kind: PATTERN_LIFECYCLE.next('surface', stage.kind),
        surfacedAt: now,
        ...WAITING_AFRESH,
      };
    }

    if (stage.kind !== 'surfaced') {
      throw new InvalidPatternError(
        `is filed only once it surfaced, and this one is ${stage.kind}`,
      );
    }

    if (this.waitingBlock(now) === 'search-asked') {
      throw new InvalidPatternError(
        'is filed only once, and a station search for this one is being asked for',
      );
    }

    return stage;
  }

  // Only Spotlight asks again a station that refused its search.
  claimedForSearch(now: Date, byPerson = false): Pattern {
    const waiting = this.fileable(now);

    if (byPerson && this.searchRefusal !== null) {
      throw new InvalidPatternError(
        'is searched again by Spotlight, as the station refused its last search',
      );
    }

    if (this.s.type !== 'station') {
      throw new InvalidPatternError(
        `goes to a station search only when it is about a station config, and this one is about ${this.s.type}`,
      );
    }

    return this.with({
      stage: { ...waiting, searchClaimedAt: now },
      keptSearchStation: this.mainStation,
    });
  }

  // searchedBefore: the station of its search before this claim, which its end and its change still belong to.
  claimReleased(claimedAt: Date, searchedBefore: StationId | null): Pattern {
    const waiting = this.claimHeldAt(claimedAt);

    if (!waiting) {
      return this;
    }

    return this.broughtForwardBy(waiting, claimedAt)
      ? this.with({
          stage: { kind: PATTERN_LIFECYCLE.next('hold', waiting.kind) },
          keptSearchStation: searchedBefore,
        })
      : this.with({
          stage: { ...waiting, searchClaimedAt: null },
          keptSearchStation: searchedBefore,
        });
  }

  // The station refused the search Spotlight asked for by itself: the claim is let go, and the pattern keeps why, so that the team sees it and Spotlight asks again later.
  searchRefused(
    claimedAt: Date,
    refusal: Pick<PatternSearchRefusal, 'reason' | 'retryAt'>,
    now: Date,
    searchedBefore: StationId | null,
  ): Pattern {
    const { reason, retryAt } = refusal;

    const waiting = this.claimHeldAt(claimedAt);

    if (!waiting || this.broughtForwardBy(waiting, claimedAt)) {
      return this.claimReleased(claimedAt, searchedBefore);
    }

    if (!nonEmpty(reason.trim())) {
      throw new InvalidPatternError(
        'keeps a refused search only with the reason the station refused it',
      );
    }

    return this.with({
      stage: {
        ...waiting,
        searchClaimedAt: null,
        searchRefusal: { at: now, reason, retryAt },
        searchFailedAt: null,
      },
      keptSearchStation: searchedBefore,
    });
  }

  // Spotlight could not start the search it asked for by itself, by an error: the claim is let go, and the pattern keeps when, so the team sees it while Spotlight asks again at its next sweep.
  searchFailed(
    claimedAt: Date,
    now: Date,
    searchedBefore: StationId | null,
  ): Pattern {
    const waiting = this.claimHeldAt(claimedAt);

    if (!waiting || this.broughtForwardBy(waiting, claimedAt)) {
      return this.claimReleased(claimedAt, searchedBefore);
    }

    return this.with({
      stage: { ...waiting, searchClaimedAt: null, searchFailedAt: now },
      keptSearchStation: searchedBefore,
    });
  }

  // The line's settings changed, or a replay let go of the station's replay set, so a station that refused its search may take it now: it is asked again without waiting.
  searchRefusalLifted(): Pattern {
    const { stage } = this.s;

    return stage.kind === 'surfaced' && stage.searchRefusal
      ? this.with({ stage: { ...stage, searchRefusal: null } })
      : this;
  }

  private broughtForwardBy(waiting: SurfacedStage, claimedAt: Date): boolean {
    return (
      this.s.evidence.source === 'corrections' &&
      waiting.surfacedAt.getTime() === claimedAt.getTime()
    );
  }

  // Again: Spotlight searches again by itself, after a search ended with a verdict, and tells the team why.
  filedToSearch(
    claimedAt: Date,
    now: Date,
    again: SearchAgain | null = null,
  ): Pattern {
    const waiting = this.claimHeldAt(claimedAt);

    if (!waiting) {
      throw new InvalidPatternError(
        'is filed to a station search only under the claim that asked for it',
      );
    }

    const filed = this.settledFiled(waiting, { kind: 'search' }, now, {
      station: this.searchedStation,
      with: null,
    });

    if (again && waiting.searchEnd !== null) {
      filed.record(
        new PatternSearchedAgain(
          this.s.id,
          this.s.workspaceId,
          this.s.teamId,
          this.s.lineId,
          this.searchedStation,
          again,
          waiting.searchEnd.at,
          now,
        ),
      );
    }

    return filed;
  }

  // Its corrections may have moved to another station since they were linked: the search of the other one does not see them there.
  canJoinSearchOf(asker: Pattern): boolean {
    return (
      !asker.id.equals(this.s.id) &&
      asker.lineId.equals(this.s.lineId) &&
      asker.leadsSearch &&
      asker.searchedStation.equals(this.mainStation) &&
      (this.filesTo === 'task' || this.filesTo === 'search')
    );
  }

  // It goes to the station search another pattern of its link asked for, and follows that search by its own rule. A pattern whose cause is in the code goes too, since the search changes the config of its station.
  searchJoined(asker: Pattern, now: Date): Pattern {
    if (!this.canJoinSearchOf(asker)) {
      throw new InvalidPatternError(
        'goes to the station search of another pattern of its line only at its own station, when that one is about the station config and asked for a search that has not changed the config yet, and this one goes to a task or a search',
      );
    }

    return this.settledFiled(this.fileable(now), { kind: 'search' }, now, {
      station: asker.searchedStation,
      with: asker.id,
    });
  }

  filed(route: PatternRoute, now: Date): Pattern {
    const waiting = this.fileable(now);
    this.ensureRouteFits(route);

    return this.settledFiled(waiting, route, now);
  }

  private ensureRouteFits(route: PatternRoute): void {
    if (!routeFits(route, this.filesTo)) {
      throw new InvalidPatternError(
        'goes to the team only when the runs show how the team works, and to a memory change only when it is about a memory',
      );
    }

    if (!changesItsMemory(route, this.s.evidence)) {
      throw new InvalidPatternError(
        'about a memory goes to a change of that same memory',
      );
    }
  }

  private claimHeldAt(claimedAt: Date): SurfacedStage | null {
    const { stage } = this.s;

    return stage.kind === 'surfaced' &&
      stage.searchClaimedAt?.getTime() === claimedAt.getTime()
      ? stage
      : null;
  }

  // A search fixes nothing until its config change merges, so the pattern is fixing since then. Only a new search replaces the merged change of the last one, whose verdict is still due.
  private settledFiled(
    waiting: SurfacedStage,
    route: PatternRoute,
    now: Date,
    search: {
      readonly station: StationId;
      readonly with: PatternId | null;
    } = { station: this.mainStation, with: null },
  ): Pattern {
    const history = { ...this.s.history, filed: this.s.history.filed + 1 };
    const { surfacedAt } = waiting;
    const filed = this.with({
      stage:
        route.kind === 'task'
          ? {
              kind: PATTERN_LIFECYCLE.next('fileToTask', waiting.kind),
              surfacedAt,
              route,
              fixProofs: [],
            }
          : route.kind === 'search'
            ? {
                kind: PATTERN_LIFECYCLE.next('fileToFix', waiting.kind),
                surfacedAt,
                route,
                fixingSince: null,
                configFix: null,
              }
            : {
                kind: PATTERN_LIFECYCLE.next('fileToFix', waiting.kind),
                surfacedAt,
                route,
                fixingSince: now,
                configFix: null,
              },
      history,
      // A pattern not about a station config keeps a search's change only while it follows that search.
      searchFix:
        route.kind === 'search' || this.s.type !== 'station'
          ? null
          : this.s.searchFix,
      canaryVerdict: route.kind === 'search' ? null : this.s.canaryVerdict,
      searchedWith: search.with,
      keptSearchStation:
        route.kind === 'search' ? search.station : this.keptSearchStation,
    });
    filed.record(new PatternSettled(this.s.id, this.s.teamId, 'filed', now));
    return filed;
  }

  // The station search it went to ended without a config change, so nothing fixes it: it waits for the team again, which can change the config by hand or dismiss it.
  searchEnded(
    reason: string,
    now: Date,
    waitsFor: SearchEndWaitsFor = 'team',
    comparedOn: string | null = null,
    handOver: SearchHandOver | null = null,
  ): Pattern {
    if (!this.awaitsConfigChange) {
      return this;
    }

    if (!nonEmpty(reason.trim())) {
      throw new InvalidPatternError(
        'goes back to the team after its search only with the reason the search ended',
      );
    }
    if (
      handOver !== null &&
      !(
        nonEmpty(handOver.searchId.trim()) &&
        nonEmpty(handOver.candidate.trim()) &&
        nonEmpty(handOver.evidence.trim()) &&
        handOver.changes.length > 0
      )
    ) {
      throw new InvalidPatternError(
        'hands a candidate over only with its search, name, evidence and changes',
      );
    }

    const waiting = this.with({
      history: { ...this.s.history, closed: this.s.history.closed + 1 },
    }).surfaced('endSearch', now, {
      searchEnd: {
        at: now,
        reason,
        waitsFor,
        comparedOn,
        seenTasks: this.usageTasks,
        handOver: waitsFor === 'team' ? handOver : null,
      },
    });
    waiting.record(
      new PatternSearchEnded(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        this.s.lineId,
        this.searchedStation,
        reason,
        now,
      ),
    );
    return waiting;
  }

  // A search that ended before Spotlight kept what it compared on: from now on it is known, and a usage pattern's tasks count from here.
  searchEndComparedOn(comparedOn: string): Pattern {
    const { stage } = this.s;

    if (
      stage.kind !== 'surfaced' ||
      stage.searchEnd === null ||
      stage.searchEnd.comparedOn !== null
    ) {
      return this;
    }

    return this.with({
      stage: {
        ...stage,
        searchEnd: {
          ...stage.searchEnd,
          comparedOn,
          seenTasks: stage.searchEnd.seenTasks ?? this.usageTasks,
        },
      },
    });
  }

  private get usageTasks(): number | null {
    const { evidence } = this.s;

    return evidence.source === 'usage' ? evidence.finding.tasks : null;
  }

  // The search that ended without a change looked again and now waits for new tasks or proposed one: the pattern follows it again, as before it ended. One waiting for a canary or a retry is filed again instead.
  // changeMergedAt: when the change it proposed merged, or null while it has not. One that merged by the time the pattern left the search is the change it knew, or one of a search it left, and fixes nothing now.
  searchResumed(now: Date, changeMergedAt: Date | null): Pattern {
    const { stage, history } = this.s;

    if (
      stage.kind !== 'surfaced' ||
      stage.searchEnd?.waitsFor !== 'team' ||
      (changeMergedAt !== null &&
        changeMergedAt.getTime() <= stage.searchEnd.at.getTime()) ||
      this.waitingBlock(now) !== null
    ) {
      return this;
    }

    const route: SearchRoute = { kind: 'search' };
    const resumed = this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next('resumeSearch', stage.kind),
        surfacedAt: stage.surfacedAt,
        route,
        fixingSince: null,
        configFix: null,
      },
      history: { ...history, closed: Math.max(0, history.closed - 1) },
      searchFix: null,
      canaryVerdict: null,
    });
    resumed.record(new PatternSettled(this.s.id, this.s.teamId, 'filed', now));
    return resumed;
  }

  // The config pull request of its search merged: the pattern is fixing from the merge, and Spotlight checks that the station's runs took the config. Its recurrence watch and settling count only runs and corrections from after the station took it, or from after the merge when Spotlight kept no fingerprint of it.
  configChangeMerged(change: MergedConfigChange): Pattern {
    const { evidence, history, stage } = this.s;

    if (
      stage.kind !== 'fixing' ||
      stage.route.kind !== 'search' ||
      stage.fixingSince !== null
    ) {
      return this;
    }

    return this.with({
      stage: {
        ...stage,
        route: stage.route,
        fixingSince: change.mergedAt,
        configFix: {
          mergedAt: change.mergedAt,
          files: change.files,
          unappliedAt: null,
          unappliedParts: null,
        },
      },
      searchFix: {
        pullRequest: change.pullRequest,
        mergedAt: change.mergedAt,
        basedOn: change.basedOn,
        fingerprint: change.fingerprint,
        takenAt: nonEmpty(change.fingerprint) ? change.takenAt : null,
        liveSince: null,
        verdict: null,
      },
      history: { ...history, merged: history.merged + 1 },
      evidence:
        evidence.source === 'usage'
          ? { ...evidence, settling: null }
          : evidence,
    });
  }

  // Spotlight saw the station take its search's merged config change: its runs count from then.
  configChangeTaken(pullRequest: PullRequestUrl, takenAt: Date): Pattern {
    const fix = this.s.searchFix;

    if (
      fix === null ||
      !fix.pullRequest.equals(pullRequest) ||
      !nonEmpty(fix.fingerprint) ||
      fix.takenAt?.getTime() === takenAt.getTime()
    ) {
      return this;
    }

    const { stage } = this.s;
    const taken = this.with({
      searchFix: { ...fix, takenAt },
      // Nobody has to apply it any more.
      ...(stage.kind === 'surfaced' && stage.searchEnd?.waitsFor === 'apply'
        ? {
            stage: {
              ...stage,
              searchEnd: { ...stage.searchEnd, waitsFor: 'applied' },
            },
          }
        : {}),
    });

    // Any other verdict told of what came since the change already.
    return this.awaitsTake &&
      this.state === 'fixing' &&
      (fix.verdict === null || fix.verdict.take === 'not-seen')
      ? taken.reopenedWhenCorrected()
      : taken;
  }

  // Its station took an outside change to the run config after its evidence: its own search waits until the runs on it measure the pattern, for a week at most. Lower on enough runs resolves it; a recurrence, a revert or the end of the wait lets the search go ahead.
  // searchedBy: the patterns that asked the searches whose merged pull requests at the station stand; a change after one of its own is no outside change, and its own search follows it.
  // aim: the patterns the change's search aimed at, by outsideChangeAimOf; a change aimed at other patterns is no outside change of this one, and its search keeps its schedule (R11-P1-102). Null when no pattern: the change may reach any pattern of the station.
  outsideChangeLive(
    change: Omit<PatternOutsideChange, 'until'>,
    searchedBy: readonly PatternId[],
    aim: readonly PatternId[] | null,
    now: Date,
  ): Pattern {
    const { stage } = this.s;
    const { searchEnd } = this;

    if (
      stage.kind !== 'surfaced' ||
      !this.takesOutsideChange ||
      searchedBy.some((each) => each.equals(this.searchAsk)) ||
      !this.matchesAim(aim) ||
      !nonEmpty(change.fingerprint) ||
      change.basedOn === change.fingerprint ||
      change.liveSince.getTime() <= this.lastSeenAt.getTime() ||
      // It waited on this change already.
      this.outsideChange?.fingerprint === change.fingerprint ||
      // Its own search ran on the change.
      (searchEnd !== null &&
        searchEnd.at.getTime() >= change.liveSince.getTime())
    ) {
      return this;
    }

    const route: SearchRoute = { kind: 'search' };

    return this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next('followOutsideChange', stage.kind),
        surfacedAt: stage.surfacedAt,
        route,
        fixingSince: change.liveSince,
        configFix: null,
      },
      searchFix: null,
      canaryVerdict: null,
      keptSearchStation: this.mainStation,
      outsideChange: {
        ...change,
        until: outsideChangeDefersUntil(change.liveSince, now),
      },
    });
  }

  // The station's run config now: once it is not the change, as when the change was reverted, or once the wait ended, its search goes ahead. While it is the change of the same search, a search aimed at other patterns never held its search: it goes ahead at once (R11-P1-102).
  outsideChangeFollowed(live: PatternLiveRunConfig, now: Date): Pattern {
    const change = this.outsideFix;

    if (!this.waitsOnOutsideChange || change === null) {
      return this;
    }

    const replaced =
      live.fingerprint !== null && live.fingerprint !== change.fingerprint;
    const sameSearch =
      live.fingerprint === change.fingerprint &&
      change.searchId !== null &&
      live.searchId === change.searchId;

    return replaced ||
      (sameSearch && !this.matchesAim(live.aim)) ||
      now.getTime() >= change.until.getTime()
      ? this.outsideChangeLeft()
      : this;
  }

  // Whether a station config change aimed at these patterns may fix it: it is one of them, is linked to one, or went to the search of one. A change with no aim may fix any pattern of its station.
  private matchesAim(aim: readonly PatternId[] | null): boolean {
    const own = [this.s.id, this.s.searchedWith, this.link?.to];

    return (
      aim === null ||
      aim.some((each) => own.some((id) => id?.equals(each) === true))
    );
  }

  // A corrections pattern's verdict on the outside change, by the test of its search's change: helped resolves it; worse lets its search go ahead. None leaves it waiting.
  outsideChangeMeasured(verdict: ChangeVerdict | null, now: Date): Pattern {
    const { stage } = this.s;

    if (
      !this.waitsOnOutsideChange ||
      stage.kind !== 'fixing' ||
      this.s.evidence.source !== 'corrections' ||
      verdict === null
    ) {
      return this;
    }

    switch (verdict.kind) {
      case 'helped':
        return this.resolved(stage, now);
      case 'worse':
        return this.outsideChangeLeft();
      case 'no-effect':
      case 'inconclusive':
      case 'not-exercised':
      case 'unmeasured':
        return this;
    }
  }

  // It waits for the team again, keeping the change so that the same change does not hold its search again.
  private outsideChangeLeft(): Pattern {
    const { stage } = this.s;

    if (stage.kind !== 'fixing') {
      return this;
    }

    return this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next('endOutsideChange', stage.kind),
        surfacedAt: stage.surfacedAt,
        ...WAITING_AFRESH,
      },
    });
  }

  // Spotlight's before/after verdict on the merged config change of its search, recorded once. A worse one has Spotlight propose reverting the change, which it never merges by itself.
  // A fixing or resolved pattern opens again on a worse or no-effect verdict, or on any other but helped once a correction came after the fix; a held usage pattern's settling reopens it after that.
  changeJudged(found: ChangeVerdict): Pattern {
    const fix = this.s.searchFix;

    if (!fix || fix.verdict !== null) {
      return this;
    }

    const verdict: ChangeVerdict =
      found.take === undefined &&
      fix.takenAt !== null &&
      fix.takenAt.getTime() > fix.mergedAt.getTime() &&
      dayOf(fix.takenAt) !== dayOf(fix.mergedAt)
        ? { ...found, sinceTake: true }
        : found;

    // Insights measures a change only on runs of its config, so its outcome also says that the station took it by now.
    const seenByInsights =
      this.awaitsTake &&
      verdict.counts === 'station-outcome' &&
      verdict.take === undefined;
    const judged = this.with({
      searchFix: {
        ...fix,
        verdict,
        ...(seenByInsights ? { takenAt: verdict.at } : {}),
      },
    });
    judged.record(
      new PatternChangeJudged(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        fix.pullRequest.value,
        verdict,
      ),
    );

    // A station's corrections say nothing of the pattern itself.
    const recurred =
      verdict.counts === undefined &&
      (verdict.kind === 'worse' ||
        verdict.kind === 'no-effect' ||
        (verdict.kind !== 'helped' &&
          this.s.evidence.source === 'corrections' &&
          this.s.evidence.members.some((each) => this.correctsAfterFix(each))));
    const next =
      recurred && (this.state === 'fixing' || this.state === 'resolved')
        ? // A not-exercised verdict is no evidence, so the recurrence itself is learned from.
          judged.reopened(verdict.at, verdict.kind !== 'not-exercised')
        : judged;

    if (verdict.kind === 'worse') {
      const rate = (seen: ChangeVerdict['before']) =>
        seen ? `${seen.count} in ${seen.runs} runs` : 'not counted';
      const { measured } = verdict;

      next.record(
        new PatternChangeWorse(
          this.s.id,
          this.s.workspaceId,
          this.s.teamId,
          fix.pullRequest,
          measured ? `${measured.runsBefore} runs` : rate(verdict.before),
          measured
            ? `${measured.runsAfter} runs, worse on ${measured.worseOn.join(', ')}`
            : rate(verdict.after),
          verdict.at,
          verdict.counts ?? 'pattern',
          verdict.afterDays,
          verdict.sinceTake,
        ),
      );
    }

    return next;
  }

  // Its station ran on after the merge without taking the change in time, so nothing fixes the pattern: it waits for the team again, which can apply the change. That says nothing of the change itself.
  changeLeftUntaken(now: Date): Pattern {
    const verdict = this.s.searchFix?.verdict;
    const reason = verdict ? untakenWords(verdict) : null;

    if (!this.missedItsTake || reason === null) {
      return this;
    }

    return this.surfaced('endSearch', now, {
      searchEnd: {
        at: now,
        reason,
        waitsFor: 'apply',
        comparedOn: null,
        seenTasks: this.usageTasks,
        handOver: null,
      },
    });
  }

  // The window before its search's change merged, read again for a usage pattern's verdict: kept when it tells more runs than the one kept.
  changeBaselineRead(before: Recurrences): Pattern {
    const fix = this.s.searchFix;

    if (
      !fix ||
      fix.verdict !== null ||
      before.runs <= (fix.before?.runs ?? 0)
    ) {
      return this;
    }

    return this.with({ searchFix: { ...fix, before } });
  }

  // The config pull request of its search waits for the station's file in the repository. Only while it waits for that change.
  searchPullRequestBlocked(block: PatternSearchBlock): Pattern {
    const known = this.s.searchBlock;

    return !this.awaitsConfigChange ||
      (known?.reason === block.reason &&
        known.since.getTime() === block.since.getTime())
      ? this
      : this.with({ searchBlock: block, searchPullRequest: null });
  }

  // The config pull request of its search no longer waits for the file: it is open, at its link once Spotlight opened it. Only while it waits for that change.
  searchPullRequestOpen(url: PullRequestUrl | null): Pattern {
    const known = this.searchPullRequest;

    return !this.awaitsConfigChange ||
      (this.s.searchBlock === null &&
        (known === null ? url === null : url?.equals(known) === true))
      ? this
      : this.with({ searchBlock: null, searchPullRequest: url });
  }

  // The canary of its search's config pull request said something of the pattern on the station's live tasks: the newest one is kept, while the pattern still follows that search.
  canaryConcluded(canary: {
    readonly pullRequest: PullRequestUrl;
    readonly verdict: PatternCanaryVerdict['kind'];
    readonly confidence: PatternCanaryVerdict['confidence'];
    readonly at: Date;
    readonly from: PatternCanaryVerdict['from'];
  }): Pattern {
    const known = this.s.canaryVerdict;

    if (
      this.route?.kind !== 'search' ||
      (known?.pullRequest.equals(canary.pullRequest) === true &&
        known.at.getTime() >= canary.at.getTime())
    ) {
      return this;
    }

    return this.with({
      canaryVerdict: {
        pullRequest: canary.pullRequest,
        kind: canary.verdict,
        confidence: canary.confidence,
        at: canary.at,
        from: canary.from,
      },
    });
  }

  // How often it was seen in a window, when Spotlight can count it back: its corrections. Null for a pattern found in usage, whose detectors do not count per run yet.
  recurrencesBetween(from: Date, until: Date): number | null {
    if (this.s.evidence.source === 'usage') {
      return null;
    }

    return this.s.evidence.members.filter(
      (each) =>
        each.at.getTime() >= from.getTime() &&
        each.at.getTime() < until.getTime(),
    ).length;
  }

  // Spotlight's verdict on the head of an open pull request of the filed fix. A new verdict, or one on a new head, is recorded, so that GitHub and the task show it before the pull request merges.
  judged(
    pullRequest: string,
    head: string,
    proof: FixProof,
    now: Date,
  ): Pattern {
    const { stage } = this.s;

    if (stage.kind !== 'filed') {
      return this;
    }

    const before = stage.fixProofs.find(
      (each) => each.pullRequest === pullRequest,
    );

    if (before?.head === head && sameFixProof(before.proof, proof)) {
      return this;
    }

    const judged = this.with({
      stage: {
        ...stage,
        fixProofs: [
          ...stage.fixProofs.filter((each) => each.pullRequest !== pullRequest),
          { pullRequest, head, proof, at: now },
        ],
      },
    });
    judged.record(
      new PatternFixJudged(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        stage.route.taskId,
        pullRequest,
        head,
        proof,
        before?.proof.kind ?? null,
      ),
    );
    return judged;
  }

  // configFiles: the files of the line's station config the fix changed, so Spotlight checks that the station took it. None when the fix did not change the station config.
  merged(now: Date, configFiles: readonly string[] = []): Pattern {
    const { history, stage } = this.s;

    if (stage.kind === 'filed') {
      return this.fixedByMerge(
        {
          kind: PATTERN_LIFECYCLE.next('merge', stage.kind),
          surfacedAt: stage.surfacedAt,
          route: stage.route,
          fixProofs: stage.fixProofs,
        },
        history,
        now,
        configFiles,
      );
    }

    // It was counted as closed when it was dismissed, but the fix merged after all.
    return stage.kind === 'dismissed' &&
      stage.closedTask !== null &&
      stage.surfacedAt !== null
      ? this.fixedByMerge(
          {
            kind: PATTERN_LIFECYCLE.next('merge', stage.kind),
            surfacedAt: stage.surfacedAt,
            route: { kind: 'task', taskId: stage.closedTask },
            fixProofs: [],
          },
          { ...history, closed: Math.max(0, history.closed - 1) },
          now,
          configFiles,
        )
      : this;
  }

  private fixedByMerge(
    fix: {
      readonly kind: 'fixing';
      readonly surfacedAt: Date;
      readonly route: TaskRoute;
      readonly fixProofs: readonly PatternFixProof[];
    },
    history: PatternHistory,
    now: Date,
    configFiles: readonly string[],
  ): Pattern {
    return this.with({
      stage: {
        ...fix,
        fixingSince: now,
        configFix:
          configFiles.length > 0
            ? {
                mergedAt: now,
                files: configFiles,
                unappliedAt: null,
                unappliedParts: null,
              }
            : null,
      },
      history: { ...history, merged: history.merged + 1 },
    }).reopenedWhenCorrected();
  }

  // Corrections it took in before Spotlight followed the merge, or saw the station take the change, made after the fix, open it again as they would have then.
  private reopenedWhenCorrected(): Pattern {
    const corrected = this.members
      .filter((each) => this.reopensOn(each))
      .map((each) => each.at.getTime());

    return corrected.length > 0
      ? this.reopened(new Date(Math.min(...corrected)))
      : this;
  }

  // What the runs of its station show of its config fix. When they still use the config from before the fix, the fix did not change the station: the pattern waits for the team again, which can apply the change or dismiss the pattern.
  stationConfigRead(read: StationConfigRead, now: Date): Pattern {
    const { stage } = this.s;

    if (stage.kind !== 'fixing' || stage.configFix === null) {
      return this;
    }

    const fix = stage.configFix;
    const outcome = configFixOutcomeOf(fix, read);

    switch (outcome.kind) {
      case 'waiting':
        return this;
      case 'changed':
      case 'unknown':
        return this.with({ stage: { ...stage, configFix: null } });
      case 'unchanged':
        return this.surfaced('findUnapplied', now, {
          configFix:
            fix.files === null
              ? {
                  mergedAt: fix.mergedAt,
                  files: null,
                  unappliedAt: now,
                  unappliedParts: null,
                }
              : {
                  mergedAt: fix.mergedAt,
                  files: fix.files,
                  unappliedAt: now,
                  unappliedParts: outcome.parts,
                },
        });
    }
  }

  // A person reverted the merged fix of the task the pattern was filed to, or the merged config change of its search, so the fix failed: the pattern waits for the team again, and the filing counts as closed, not merged. One the team has back already, to apply the change, waits because of the revert now.
  // One Spotlight dismissed because every pull request of its task had closed goes back too: a revert heard before the late merge it undoes says that the fix merged and failed.
  // revert.madeAt: when it was reverted; left out when that is not known.
  fixReverted(
    revert: {
      by: PullRequestUrl | null;
      reason: string | null;
      fix?: PullRequestUrl | null;
      madeAt?: Date | null;
    },
    now: Date,
  ): Pattern {
    const { history, searchFix, stage } = this.s;
    const { state, route } = this;
    const ofClosedTask = this.closedTask !== null;
    const ofTask =
      (route?.kind === 'task' || ofClosedTask) &&
      PATTERN_LIFECYCLE.can('revert', state);
    const ofSearch =
      route?.kind === 'search' &&
      searchFix !== null &&
      (state === 'fixing' || state === 'resolved');
    const leftOf =
      stage.kind === 'surfaced' && this.leftWithItsChange ? stage : null;

    if (leftOf === null && !ofTask && !ofSearch) {
      return this;
    }

    const fix =
      revert.fix ?? (ofTask ? null : (searchFix?.pullRequest ?? null));

    if (revert.by === null && fix === null) {
      throw new InvalidPatternError(
        'is undone only by a revert it names, or for a fix it names',
      );
    }

    // Counted as closed already when Spotlight dismissed it.
    const undone = this.with({
      history: ofClosedTask ? history : undoneOf(history, state !== 'filed'),
      searchFix: null,
    });
    const fixRevert = {
      at: revert.madeAt ?? now,
      madeAt: revert.madeAt ?? null,
      by: revert.by,
      reason: revertReasonOf(revert.reason),
      fix,
    };
    const waiting =
      leftOf === null
        ? undone.surfaced('revert', now, { fixRevert })
        : undone.with({ stage: { ...leftOf, searchEnd: null, fixRevert } });
    waiting.recordReverted(fixRevert);
    return waiting;
  }

  private recordReverted(revert: PatternFixRevert): void {
    this.record(
      new PatternFixReverted(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        revert.by,
        revert.reason,
        revert.at,
      ),
    );
  }

  // A person reverted a merged pull request of its task, heard at any time. The task may have landed a fix again since: then that fix counts from its merge, as if both had been heard in time, and the pattern never goes back to the team.
  // An older revert than the one it waits because of says nothing new, and one older than its fix only that the config of the fix is not in the files of the pull request it undid. A revert in the same moment as the fix merged, or at no known time, counts as after it, as landedAgainAt says.
  taskFixReverted(
    revert: TimedRevert,
    task: FixTask,
    now: Date,
    configFiles: readonly string[] | null = null,
  ): Pattern {
    const { stage } = this.s;

    if (
      stage.kind === 'surfaced' &&
      stage.cameBackAfter?.equals(task.id) === true
    ) {
      return this.leavesRevert(task, revert, now)
        ? this
        : this.revertedAfterComeback(stage, revert).landedAgain(
            task,
            now,
            configFiles,
          );
    }

    if (!this.waitsOnFixOf(task) && !this.goesWith(task)) {
      return this;
    }

    if (this.fixedAfter(revert)) {
      return configFiles === null || landedAgainAt(task, revert) === null
        ? this
        : this.configFixIn(configFiles);
    }

    if (stage.kind === 'surfaced') {
      return stage.fixRevert === null ||
        stage.fixRevert.by?.equals(revert.by) === true ||
        !revertedAfter(revert, stage.fixRevert)
        ? this
        : this.revertedAgain(stage, stage.fixRevert, revert, now).landedAgain(
            task,
            now,
            configFiles,
          );
    }

    const landedAt = landedAgainAt(task, revert);

    if (landedAt === null) {
      return this.fixReverted(revert, now);
    }

    return stage.kind === 'fixing' || stage.kind === 'resolved'
      ? this.fixedAgain(task.id, landedAt, configFiles)
      : this.merged(landedAt, configFiles ?? []);
  }

  // The files its merged fix changed, once those of a pull request that was reverted before are left out: the runs never take these.
  private configFixIn(files: readonly string[]): Pattern {
    const { stage } = this.s;

    if (
      stage.kind !== 'fixing' ||
      !stage.configFix?.files ||
      (stage.configFix.files.length === files.length &&
        stage.configFix.files.every((each) => files.includes(each)))
    ) {
      return this;
    }

    return this.with({
      stage: {
        ...stage,
        configFix: files.length === 0 ? null : { ...stage.configFix, files },
      },
    });
  }

  // Whether its fix merged after a revert, which then undid an earlier one.
  fixedAfter(revert: TimedRevert): boolean {
    return (
      this.fixingSince !== null &&
      revert.madeAt !== null &&
      this.fixingSince.getTime() > revert.madeAt.getTime()
    );
  }

  // Whether a revert that Spotlight only finds recorded says nothing of its fix: the task may have merged that fix after the revert, and nothing says so any more. One that is still checked since the very merge that was reverted, or an earlier one, is sure to be undone. An event says a revert that was just made, so there a time that is not known leaves the pattern with the team.
  leavesRecordedRevert(task: FixTask, revert: TimedRevert, now: Date): boolean {
    if (mergedSince(task, revert).kind === 'not-known') {
      const earliest = madeNoEarlierThan(revert, task.pullRequests);

      return (
        this.state !== 'fixing' ||
        this.fixingSince === null ||
        earliest === null ||
        this.fixingSince.getTime() > earliest.getTime()
      );
    }

    return this.cameBackAfter !== null && this.leavesRevert(task, revert, now);
  }

  // Whether a revert heard after it came back changes nothing: the task had merged another fix between the revert and the comeback, whatever it has open or merged since, a search is being asked for it, or its fixes go elsewhere by now.
  private leavesRevert(task: FixTask, revert: TimedRevert, now: Date): boolean {
    const since = mergedSince(task, revert);
    const { surfacedAt } = this;

    return (
      this.waitingBlock(now) === 'search-asked' ||
      (this.filesTo !== 'task' && this.filesTo !== 'search') ||
      (since.kind === 'merged' &&
        surfacedAt !== null &&
        since.first.getTime() < surfacedAt.getTime())
    );
  }

  // It had come back after the fix already, as when a person says what broke and then reverts it: it still waits for the team since then, but because of the revert. What Spotlight tried by itself since then is over, as it tries no more.
  private revertedAfterComeback(
    stage: SurfacedStage,
    revert: TimedRevert,
  ): Pattern {
    const fixRevert = {
      at: revert.madeAt ?? stage.surfacedAt,
      madeAt: revert.madeAt,
      by: revert.by,
      reason: revertReasonOf(revert.reason),
      fix: revert.fix,
    };
    const reverted = this.with({
      history: undoneOf(this.s.history, true),
      stage: {
        kind: stage.kind,
        surfacedAt: stage.surfacedAt,
        ...WAITING_AFRESH,
        fixRevert,
      },
    });
    reverted.recordReverted(fixRevert);
    return reverted;
  }

  // The fix the task landed again was reverted too, before Spotlight heard that it merged.
  private revertedAgain(
    stage: SurfacedStage,
    before: PatternFixRevert,
    revert: TimedRevert,
    now: Date,
  ): Pattern {
    const fixRevert = {
      at: revert.madeAt ?? stage.surfacedAt,
      madeAt: revert.madeAt,
      by: revert.by,
      reason: revertReasonOf(revert.reason),
      fix: revert.fix,
    };
    const again = this.with({ stage: { ...stage, fixRevert } });
    again.record(
      new PatternRevertOver(this.s.id, this.s.teamId, before.at, now),
    );
    again.recordReverted(fixRevert);
    return again;
  }

  // It waits for the team because a fix of this task was reverted, and the task landed a fix again with another pull request since: that fix counts as merged and is checked as any other. Whatever a person decided about it meanwhile, as to dismiss it or to file it to another task, ended the wait, so nothing moves.
  // revertMadeAt: when the revert was made, for a pattern that went back to the team before Spotlight knew it.
  landedAgain(
    task: FixTask,
    now: Date,
    configFiles: readonly string[] | null = null,
    revertMadeAt: Date | null = null,
  ): Pattern {
    const revert = this.fixRevert;
    const landedAt =
      revert !== null && this.waitsOnFixOf(task)
        ? landedAgainAt(task, {
            fix: revert.fix,
            madeAt: revert.madeAt ?? revertMadeAt,
          })
        : null;

    if (revert === null || landedAt === null) {
      return this;
    }

    // Recorded before a correction made since opens it again.
    const back = this.with({});
    back.record(new PatternSettled(this.s.id, this.s.teamId, 'filed', now));
    back.record(
      new PatternRevertOver(this.s.id, this.s.teamId, revert.at, now),
    );
    return back.fixedAgain(task.id, landedAt, configFiles);
  }

  // Whether the revert its notice of that time tells of is no longer why it waits: its task fixed it since, or it waits for another reason, such as a later revert.
  isPastRevertAt(at: Date): boolean {
    switch (this.state) {
      case 'fixing':
      case 'resolved':
        return true;
      case 'surfaced':
        return (
          this.fixRevert === null || this.fixRevert.at.getTime() > at.getTime()
        );
      case 'watching':
      case 'filed':
      case 'dismissed':
        return false;
    }
  }

  // It waits for the team because of the revert of a fix of this task.
  private waitsOnFixOf(task: FixTask): boolean {
    const fix = this.fixRevert?.fix ?? null;

    return (
      fix !== null &&
      this.filesTo === 'task' &&
      task.pullRequests.some((each) => each.url.equals(fix))
    );
  }

  private goesWith(task: FixTask): boolean {
    return (this.fixedIn ?? this.closedTask)?.equals(task.id) === true;
  }

  // Counted once, by how its last fix ended. What the runs showed of the fix before does not count for this one.
  private fixedAgain(
    taskId: TaskId,
    landedAt: Date,
    configFiles: readonly string[] | null,
  ): Pattern {
    const { evidence, history, stage } = this.s;
    const { surfacedAt } = this;

    if (surfacedAt === null) {
      throw inconsistent('was fixed without surfacing');
    }

    const unsettled =
      evidence.source === 'usage'
        ? this.with({ evidence: { ...evidence, settling: null } })
        : this;

    return unsettled.fixedByMerge(
      {
        kind: PATTERN_LIFECYCLE.next('landAgain', stage.kind),
        surfacedAt,
        route: { kind: 'task', taskId },
        fixProofs: this.fixProofs,
      },
      stage.kind === 'surfaced'
        ? { ...history, closed: Math.max(0, history.closed - 1) }
        : { ...history, merged: Math.max(0, history.merged - 1) },
      landedAt,
      // Those it already checks may be of the reverted fix, but to check none would pass over a config that never changed.
      configFiles ??
        (stage.kind === 'fixing' ? stage.configFix?.files : null) ??
        [],
    );
  }

  // Its task is deleted, so no fix is on its way.
  abandoned(now: Date): Pattern {
    if (!PATTERN_LIFECYCLE.can('abandon', this.state)) {
      return this.keptTaskLeft();
    }

    return this.dismissedAt('abandon', null, now);
  }

  // Whether it still counts as filed although every pull request of its task ended, or as dismissed although one of them merged after all.
  missedEndOf(pullRequests: readonly FixPullRequest[]): boolean {
    return (
      allEnded(pullRequests) &&
      (this.state === 'filed' ||
        (this.closedTask !== null && pullRequests.some((each) => each.merged)))
    );
  }

  // Its fix counts from its last merge, not from when Spotlight heard of it: the runs and corrections in between came after the fix.
  followed(
    pullRequests: readonly FixPullRequest[],
    now: Date,
    configFiles: readonly string[] = [],
  ): Pattern {
    if (!allEnded(pullRequests)) {
      return this;
    }

    return pullRequests.some((each) => each.merged)
      ? this.merged(lastMergedAt(pullRequests) ?? now, configFiles)
      : this.closedUnmerged(now);
  }

  // Every pull request of its task closed without a merge: as abandoned, but one of them can still merge.
  private closedUnmerged(now: Date): Pattern {
    return PATTERN_LIFECYCLE.can('abandon', this.state)
      ? this.dismissedAt('abandon', null, now, undefined, null, this.fixedIn)
      : this;
  }

  // The task whose pull requests closed, or whose fix it came back after, is deleted: no merge or revert of it changes the pattern any more.
  keptTaskLeft(): Pattern {
    const { stage } = this.s;

    if (stage.kind === 'surfaced' && stage.cameBackAfter !== null) {
      return this.with({ stage: { ...stage, cameBackAfter: null } });
    }

    return stage.kind === 'dismissed' && stage.closedTask !== null
      ? this.with({ stage: { ...stage, closedTask: null } })
      : this;
  }

  // The task it was filed to completed without a pull request: a person fixed it by hand, often in the station config, or found it fixed already. It is watched as any fix is.
  // configAppliedAt: when the line's config was first applied after filing, so Spotlight checks that the station's runs took it; null when it was not.
  taskCompleted(
    pullRequests: readonly FixPullRequest[],
    now: Date,
    configAppliedAt: Date | null,
  ): Pattern {
    const { stage } = this.s;

    if (stage.kind !== 'filed' || pullRequests.length > 0) {
      return this;
    }

    return this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next('merge', stage.kind),
        surfacedAt: stage.surfacedAt,
        route: stage.route,
        fixingSince: now,
        fixProofs: stage.fixProofs,
        configFix: configAppliedAt
          ? {
              mergedAt: configAppliedAt,
              files: null,
              unappliedAt: null,
              unappliedParts: null,
            }
          : null,
      },
      history: { ...this.s.history, merged: this.s.history.merged + 1 },
    });
  }

  // The agent of the task it was filed to handed the task back with no pull request, since the cause is not in the code: the slot frees, and the pattern waits for the team with the agent's reason.
  // A cause the agent found in the station config makes it a pattern about that config, which a station search fixes.
  handedBack(taskId: TaskId, reason: string, now: Date): Pattern {
    if (this.state !== 'filed' || !this.fixedIn?.equals(taskId)) {
      return this;
    }

    const told = reason.trim();

    return this.causedInConfig(told).surfaced('handBack', now, {
      handBack: {
        at: now,
        taskId,
        reason: nonEmpty(told) ? told : 'The agent gave no reason.',
      },
    });
  }

  withdrawn(now: Date): Pattern {
    if (this.isWithdrawn) {
      return this;
    }

    const withdrawn = new Pattern(this.s, true);
    withdrawn.inheritEvents(this);
    withdrawn.record(
      new PatternSettled(this.s.id, this.s.teamId, 'withdrawn', now),
    );
    if (this.holdsSlot) {
      withdrawn.record(new PatternSlotFreed(this.s.id, this.s.lineId));
    }
    return withdrawn;
  }

  // Whether it waits for a station search at this station: one it went to whose change has not merged, or one it is being filed to.
  waitsForSearchAt(stationId: StationId): boolean {
    const searching = this.awaitsConfigChange || this.searchClaimedAt !== null;

    return searching && this.searchedStation.equals(stationId);
  }

  // Being filed, or a filed task or merged config fix follows its station: its members stay where they are until then.
  get keepsMembers(): boolean {
    const { stage } = this.s;

    return (
      this.searchClaimedAt !== null ||
      stage.kind === 'filed' ||
      (stage.kind === 'fixing' && !this.awaitsConfigChange)
    );
  }

  // Some of its corrections turned out to be about the work of another station. Once that moves most of them, a search at the station it was searched at no longer fixes it: it leaves that search and waits for the team again, which can ask for a search where the mistakes were made.
  reattributed(
    stations: ReadonlyMap<string, StationId>,
    stationName: (stationId: StationId) => string,
    now: Date,
  ): Pattern {
    const { evidence } = this.s;

    if (evidence.source !== 'corrections' || this.keepsMembers) {
      return this;
    }

    const members = evidence.members.map((each) => {
      const stationId = stations.get(each.correctionId.value);

      return stationId && !stationId.equals(each.stationId)
        ? { ...each, stationId }
        : each;
    });

    if (members.every((each, at) => each === evidence.members[at])) {
      return this;
    }

    const moved = { evidence: { ...evidence, members } };
    const searched = this.searchedStation;
    const main = this.with(moved).mainStation;

    return this.awaitsConfigChange &&
      !main.equals(this.mainStation) &&
      !main.equals(searched)
      ? this.searchEnded(
          `Its corrections are about work done at ${stationName(main)}, not at ${stationName(searched)}, where it was searched.`,
          now,
        ).with({ ...moved, keptSearchStation: main, searchedWith: null })
      : this.with(moved);
  }

  forgot(taskId: TaskId, now: Date): Pattern {
    const { evidence } = this.s;

    if (evidence.source === 'usage') {
      const finding = evidence.finding.withoutTask(taskId);

      return finding === evidence.finding
        ? this
        : this.with({ evidence: { ...evidence, finding } });
    }

    return this.keeping((each) => !each.taskId.equals(taskId), now);
  }

  // Whether it keeps a correction found caused outside the station until it settles: while it is filed or fixing, its search's open config change and canary included, so letting the correction go never withdraws a pattern with a change on its way.
  get holdsFoundCauses(): boolean {
    return this.keepsMembers || this.awaitsConfigChange;
  }

  // One of its corrections turned out to be caused outside the station: it is grouped again with that cause known. A resolved or dismissed pattern keeps it as history.
  without(correctionId: CorrectionId, now: Date): Pattern {
    return this.state === 'resolved' || this.state === 'dismissed'
      ? this
      : this.keeping((each) => !each.correctionId.equals(correctionId), now);
  }

  private keeping(
    kept: (member: PatternMember) => boolean,
    now: Date,
  ): Pattern {
    const { evidence } = this.s;

    if (evidence.source !== 'corrections') {
      return this;
    }

    const members = evidence.members.filter(kept);

    if (members.length === evidence.members.length) {
      return this;
    }

    if (members.length === 0) {
      return this.withdrawn(now);
    }

    const check = evidence.historyCheck;
    const results = check?.results.filter((each) =>
      members.some((member) => member.correctionId.equals(each.correctionId)),
    );

    return this.with({
      evidence: {
        ...evidence,
        members,
        historyCheck:
          check && results && results.length > 0
            ? HistoryCheck.of({ command: check.command, at: check.at, results })
            : null,
      },
    });
  }

  dismissed(by: UserId, now: Date, reason: string | null = null): Pattern {
    const trimmed = reason?.trim() ?? '';
    const said = trimmed.length > 0 ? trimmed : null;

    if (said !== null && said.length > MAX_DISMISSAL_REASON) {
      throw new InvalidPatternError(
        `keeps a dismissal reason of at most ${MAX_DISMISSAL_REASON} characters`,
      );
    }

    if (this.state === 'filed' && this.fixedIn) {
      return this.dismissedAt('abandon', by, now, undefined, said);
    }

    if (this.state === 'fixing') {
      if (this.route?.kind !== 'team') {
        throw new InvalidPatternError(
          'is dismissed while fixing only when it settles from when it surfaced',
        );
      }

      return this.dismissedAt('dismissSettling', by, now, undefined, said);
    }

    PATTERN_LIFECYCLE.next(
      'dismiss',
      this.state,
      ({ from }) =>
        new InvalidPatternError(
          `is dismissed only while it waits for the team or its maintenance task, and this one is ${from}`,
        ),
    );

    return this.dismissedAt('dismiss', by, now, undefined, said);
  }

  // A pattern whose config fix is still being checked does not resolve by quiet days: a quiet station is where a fix can fail to apply unseen, so it waits until a run shows the config.
  quiet(now: Date): Pattern {
    const { stage } = this.s;

    if (
      this.s.evidence.source !== 'corrections' ||
      stage.kind !== 'fixing' ||
      stage.configFix !== null ||
      // Quiet days are no measure of an outside change: only fewer corrections on its runs are.
      this.outsideFix !== null ||
      stage.fixingSince === null ||
      (this.fixedByConfigChange && this.awaitsTake) ||
      // A correction after the fix that waits for the verdict on its change starts the quiet days again, and so does the station taking the change.
      now.getTime() -
        Math.max(
          stage.fixingSince.getTime(),
          (this.fixedByConfigChange ? this.fixRunsSince : null)?.getTime() ?? 0,
          this.lastSeenAt.getTime(),
        ) <
        RESOLVED_AFTER_MS
    ) {
      return this;
    }

    return this.resolved(stage, now);
  }

  private resolved(
    fixing: Extract<PatternStage, { kind: 'fixing' }>,
    now: Date,
  ): Pattern {
    if (fixing.fixingSince === null) {
      throw new InvalidPatternError(
        'resolves only once something fixed it, and the config change of its search has not merged',
      );
    }

    const resolved = this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next('resolve', fixing.kind),
        surfacedAt: fixing.surfacedAt,
        route: fixing.route,
        fixingSince: fixing.fixingSince,
      },
    });
    if (fixing.route.kind === 'team' || this.outsideFix !== null) {
      resolved.record(
        new PatternSettled(this.s.id, this.s.teamId, 'resolved', now),
      );
    }
    return resolved;
  }

  checked(check: HistoryCheck): Pattern {
    const evidence = this.correctionEvidence(
      'is checked against its history only when it comes from corrections',
    );

    if (this.state !== 'filed' && this.state !== 'fixing') {
      throw new InvalidPatternError(
        `is checked against its history only once it is filed, and this one is ${this.state}`,
      );
    }

    this.assertOwnCorrections(check);

    const checked = this.with({
      evidence: { ...evidence, historyCheck: check },
    });
    const taskId = this.fixedIn;

    if (taskId) {
      checked.record(new PatternChecked(this.s.id, taskId));
    }

    return checked;
  }

  assertReplayCheck(check: HistoryCheck, asOf: Date): void {
    this.correctionEvidence(
      'is checked against its history only when it comes from corrections',
    );
    this.assertOwnCorrections(check, this.membersAsOf(asOf));
  }

  private assertOwnCorrections(
    check: HistoryCheck,
    members: readonly PatternMember[] = this.members,
  ): void {
    if (
      !check.results.every((result) =>
        members.some((each) => each.correctionId.equals(result.correctionId)),
      )
    ) {
      throw new InvalidPatternError(
        'history check reports only corrections of its pattern',
      );
    }
  }

  private correctionEvidence(reason: string): CorrectionEvidence {
    if (this.s.evidence.source !== 'corrections') {
      throw new InvalidPatternError(reason);
    }

    return this.s.evidence;
  }

  private usageEvidence(reason: string): UsageEvidence {
    if (this.s.evidence.source !== 'usage') {
      throw new InvalidPatternError(reason);
    }

    return this.s.evidence;
  }

  private foundAgain(found: UsageFinding): Pattern {
    const evidence = this.usageEvidence('is measured only from usage');
    const handedBack = handBackCauseOf(evidence.finding);
    const finding = handedBack ? found.withConfigCause(handedBack) : found;
    const type = this.retyped(finding);

    if (evidence.finding.equals(finding) && type === this.s.type) {
      return this;
    }

    const { stage } = this.s;

    return this.with({
      type,
      summary: finding.summary,
      evidence: { ...evidence, finding },
      stage:
        type === 'station' || stage.kind !== 'surfaced'
          ? stage
          : { ...stage, searchRefusal: null },
    });
  }

  private causedInConfig(note: string): Pattern {
    const { evidence } = this.s;

    if (this.s.type !== 'codebase' || !namesStationConfig(note)) {
      return this;
    }

    // Nothing retypes a pattern of corrections, so its type alone keeps it with the station config.
    if (evidence.source === 'corrections') {
      return this.with({ type: 'station' });
    }

    if (!usagePatternTypesOf(evidence.detector).includes('station')) {
      return this;
    }

    const finding = evidence.finding.withConfigCause({
      kind: 'hand-back',
      note,
    });

    return this.with({
      type: usagePatternTypeOf(finding),
      evidence: { ...evidence, finding },
    });
  }

  // Its type follows how its evidence is classified while nothing routes it, so that a pattern typed before the rule changed takes the new type.
  private retyped(finding: UsageFinding): PatternType {
    const unrouted =
      this.route === null &&
      this.closedTask === null &&
      this.searchClaimedAt === null &&
      this.searchEnd === null &&
      this.fixRevert === null &&
      this.s.searchFix === null;

    return unrouted ? usagePatternTypeOf(finding) : this.s.type;
  }

  // A config change with a kept fingerprint fails only on runs of that config.
  private measuresOnItsFix(
    found: UsageFinding,
    finding: UsageFinding,
    tookEffectAt: Date | null,
  ): boolean {
    if (this.fixedByConfigChange && this.fixRunsSince !== null) {
      return (
        tookEffectAt !== null &&
        finding.from.getTime() >= tookEffectAt.getTime()
      );
    }

    return (
      this.measuresAfterFix(finding) &&
      !this.measuresBeforeConfigChange(found, finding, tookEffectAt)
    );
  }

  // A run on the config it was found on before its config change took effect never shows that the change failed. One after it does: the change was rolled back.
  private measuresBeforeConfigChange(
    found: UsageFinding,
    finding: UsageFinding,
    tookEffectAt: Date | null,
  ): boolean {
    return (
      this.fixedByConfigChange &&
      found.agentFingerprint !== null &&
      finding.agentFingerprint === found.agentFingerprint &&
      (tookEffectAt === null || finding.from.getTime() < tookEffectAt.getTime())
    );
  }

  private measuresAfterFix(finding: UsageFinding): boolean {
    return this.isAfterFix(finding.from);
  }

  // A config change fixes nothing until its station took it, which may be long after it merged, or never.
  private isAfterFix(at: Date): boolean {
    if (this.fixedByConfigChange && this.awaitsTake) {
      return false;
    }

    const liveSince = this.fixedByConfigChange ? this.fixRunsSince : null;

    return [this.fixingSince, liveSince].every(
      (since) => since === null || at.getTime() > since.getTime(),
    );
  }

  private comesBack(finding: UsageFinding, now: Date): boolean {
    const { dismissal } = this;

    return (
      dismissal !== null &&
      ((!settlesByReview(finding.detector) &&
        finding.from.getTime() > dismissal.at.getTime() &&
        finding.measure.value >=
          comebackMeasureOf(finding.detector, finding.measure.threshold)) ||
        now.getTime() >= dismissal.until.getTime())
    );
  }

  // Before its search's change merged, nothing fixed it, so a correction is evidence and not a recurrence.
  // A recurrence after its fix waits for the before/after verdict on its search's change, when that verdict can count it, rather than reopen on one.
  private get holdsForVerdict(): boolean {
    return (
      this.route?.kind === 'search' &&
      this.s.searchFix !== null &&
      this.s.searchFix.verdict === null &&
      !this.watchesStationHarm
    );
  }

  private reopensOn(member: PatternMember): boolean {
    return this.correctsAfterFix(member) && !this.holdsForVerdict;
  }

  private correctsAfterFix(member: PatternMember): boolean {
    return (
      !this.awaitsConfigChange &&
      !this.isRevertOfItsFix(member) &&
      this.isAfterFix(member.at)
    );
  }

  // The correction that a revert of its own fix left says nothing that the revert does not: taskFixReverted sends it back to the team with the reason. If the correction did so first, the pattern would seem to have come back after a fix that held, and the revert would no longer find it.
  private isRevertOfItsFix(member: PatternMember): boolean {
    return (
      member.revert &&
      (this.fixedIn ?? this.closedTask)?.equals(member.taskId) === true
    );
  }

  private dismissedAt(
    event: PatternDismissing,
    by: UserId | null,
    now: Date,
    until = new Date(now.getTime() + DISMISSED_FOR_MS),
    reason: string | null = null,
    closedTask: TaskId | null = null,
  ): Pattern {
    const history =
      by === null && event !== 'keep'
        ? { ...this.s.history, closed: this.s.history.closed + 1 }
        : { ...this.s.history, dismissed: this.s.history.dismissed + 1 };
    const dismissed = this.with({
      history,
      stage: {
        kind: PATTERN_LIFECYCLE.next(event, this.state),
        surfacedAt: this.surfacedAt,
        dismissal: { by, at: now, until, reason },
        closedTask,
      },
    });
    dismissed.record(
      new PatternSettled(this.s.id, this.s.teamId, 'dismissed', now),
    );
    return dismissed;
  }

  private surfacedWhenReady(now: Date, surfaces: boolean): Pattern {
    return surfaces && readyBy(this.recentTally(now))
      ? this.surfaced('surface', now)
      : this;
  }

  private comebackWhenDue(now: Date, surfaces: boolean): Pattern {
    const { dismissal } = this;

    if (!dismissal || !surfaces) {
      return this;
    }

    const since = tallyOf(
      this.members.filter((each) => each.at.getTime() > dismissal.at.getTime()),
    );
    const due =
      readyBy(since, COMEBACK_TIMES) ||
      (now.getTime() >= dismissal.until.getTime() &&
        readyBy(this.recentTally(now)));

    return due ? this.surfaced('comeBack', now) : this;
  }

  private reopened(now: Date, byVerdict = false): Pattern {
    const reopened = this.surfaced('reopen', now, {
      cameBackAfter: this.fixedIn,
    });
    reopened.record(
      new PatternReopened(
        this.s.id,
        this.s.teamId,
        this.fixedIn,
        reopened.summary,
        this.source,
        byVerdict,
      ),
    );
    return reopened;
  }

  private surfacedEvidence(): SurfacedEvidence {
    const { evidence } = this.s;
    const tally = this.tally;

    return evidence.source === 'corrections'
      ? { source: 'corrections', corrections: tally.seen, tasks: tally.tasks }
      : {
          source: 'usage',
          detector: evidence.detector,
          runs: tally.seen,
          tasks: tally.tasks,
          proposal: evidence.finding.proposal,
          headline: evidence.finding.prose?.headline ?? null,
        };
  }

  private surfaced(
    event: PatternSurfacing,
    now: Date,
    waiting: Partial<WaitingForTheTeam> = {},
  ): Pattern {
    const { evidence } = this.s;
    const surfaced = this.with({
      stage: {
        kind: PATTERN_LIFECYCLE.next(event, this.state),
        surfacedAt: now,
        ...WAITING_AFRESH,
        ...waiting,
      },
      evidence:
        evidence.source === 'corrections'
          ? { ...evidence, historyCheck: null }
          : evidence,
    });
    surfaced.record(
      new PatternSurfaced(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        this.s.lineId,
        surfaced.summary,
        this.s.type,
        surfaced.surfacedEvidence(),
        surfaced.filesTo === 'team',
        now,
      ),
    );
    return surfaced.settlingWhenTheTeamWorks();
  }

  // A pattern about how the team works settles from when it surfaced: its notice is the change.
  private settlingWhenTheTeamWorks(): Pattern {
    const { stage } = this.s;

    return stage.kind !== 'surfaced' || this.filesTo !== 'team'
      ? this
      : this.with({
          stage: {
            kind: PATTERN_LIFECYCLE.next('fileToFix', stage.kind),
            surfacedAt: stage.surfacedAt,
            route: TEAM_ROUTE,
            fixingSince: stage.surfacedAt,
            configFix: null,
          },
        });
  }

  private with(change: Partial<PatternFields>): Pattern {
    if (this.isWithdrawn) {
      throw new InvalidPatternError('changes no more once withdrawn');
    }

    const merged = { ...this.s, ...change };
    const next = new Pattern({
      ...merged,
      evidence: settlingKept(merged),
      outsideChange:
        settlesOnOutsideChange(merged) ||
        (merged.type === 'station' && merged.stage.kind === 'surfaced')
          ? (merged.outsideChange ?? null)
          : null,
      searchBlock: awaitsChangeIn(merged.stage) ? merged.searchBlock : null,
      searchPullRequest: awaitsChangeIn(merged.stage)
        ? merged.searchPullRequest
        : null,
    });
    next.inheritEvents(this);
    if (this.holdsSlot && !next.holdsSlot) {
      next.record(new PatternSlotFreed(this.s.id, this.s.lineId));
    }
    return next;
  }

  private get waitingForTheTeam(): WaitingForTheTeam | null {
    return this.s.stage.kind === 'surfaced' ? this.s.stage : null;
  }
}
