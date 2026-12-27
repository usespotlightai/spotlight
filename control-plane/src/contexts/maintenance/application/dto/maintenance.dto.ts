import type { StationIcon } from '@maintenance/application/ports/station-icons.port';
import type { SearchHandOverChange } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternState } from '@maintenance/domain/lifecycles/pattern.lifecycle';
import type {
  ChangeOutcome,
  ChangeVerdictConfidence,
} from '@maintenance/domain/services/config-change-verdict';
import type { FilingBlock } from '@maintenance/domain/services/filing-block';
import type { StationDelivers } from '@maintenance/domain/services/filing-station';
import type {
  FixProofConclusion,
  FixProofKind,
} from '@maintenance/domain/services/fix-proof';
import type { MaintenanceMeasures } from '@maintenance/domain/services/maintenance-measures';
import type { MemoryChangePullRequest } from '@maintenance/domain/services/memory-change-pull-request';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { CorrectionUncheckable } from '@maintenance/domain/value-objects/correction-uncheckable';
import type { CheckOutcome } from '@maintenance/domain/value-objects/history-check';
import type {
  LessonComponent,
  LessonConfidence,
  LessonKind,
  LessonScope,
  LessonSource,
  LessonVerdict,
} from '@maintenance/domain/value-objects/lesson-evidence';
import type { PatternFilingKind } from '@maintenance/domain/value-objects/pattern-route';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import type { ConfigFixPartKind } from '@maintenance/domain/value-objects/run-config';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import type { RunsWaitingFor } from '@maintenance/domain/value-objects/usage-settling';

export interface RateChangeDto {
  readonly before: number | null;
  readonly after: number | null;
}

export interface PatternRouteDto {
  readonly kind: PatternFilingKind;
  readonly taskId: string | null;
  readonly proposalId: string | null;
  readonly revisionId: string | null;
  readonly retirementId: string | null;
  readonly pullRequest: MemoryChangePullRequest | null;
}

export interface HistoryCheckDto {
  readonly command: string;
  readonly at: string;
  readonly caught: number;
  readonly missed: number;
  readonly tooWide: number;
  readonly notCheckable: number;
}

export type ProsePartDto =
  | { readonly kind: 'text' | 'value'; readonly text: string }
  | {
      readonly kind: 'station';
      readonly text: string;
      readonly icon: StationIcon | null;
    };

export interface FindingProseDto {
  readonly headline: string;
  readonly paragraphs: readonly (readonly ProsePartDto[])[];
  readonly share: {
    readonly part: string;
    readonly rest: string;
    readonly percent: number;
  } | null;
  readonly proposal: readonly ProsePartDto[] | null;
  readonly examplesLead: string | null;
}

export interface UsageFindingDto {
  readonly proposal: string | null;
  readonly prose: FindingProseDto | null;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  readonly examples: readonly {
    readonly runId: string;
    readonly taskTitle: string | null;
    readonly beganAt: string;
    readonly note: string;
    readonly output: string | null;
    readonly failedTests: readonly string[];
  }[];
}

export interface PatternSearchEndDto {
  readonly at: string;
  readonly reason: string;
}

export interface PatternSearchEndedDto extends PatternSearchEndDto {
  readonly waitsFor: 'team' | 'canary' | 'retry' | 'apply' | 'applied';
  readonly handOver: SearchHandOverDto | null;
}

export interface SearchHandOverDto {
  readonly searchId: string;
  readonly candidate: string;
  readonly evidence: string;
  readonly changes: readonly SearchHandOverChange[];
}

export interface ConfigFixPartDto {
  readonly kind: ConfigFixPartKind;
  readonly key: string | null;
}

export interface PatternConfigFixDto {
  readonly mergedAt: string;
  readonly files: readonly string[] | null;
  readonly unappliedAt: string | null;
  readonly unappliedParts: readonly ConfigFixPartDto[] | null;
}

export interface PatternFixRevertDto {
  readonly at: string;
  readonly pullRequest: string;
  readonly number: number | null;
  readonly reason: string | null;
  readonly fix: string | null;
  readonly fixNumber: number | null;
}

// A fix the pattern's task landed after a person reverted the one before.
export interface PatternFixLandedAgainDto {
  // The pull request that landed it.
  readonly pullRequest: string;
  readonly number: number | null;
  readonly revertedBy: string;
  readonly reason: string | null;
  // The fix that was reverted, when Spotlight knows it.
  readonly reverted: string | null;
}

export interface PatternSearchPullRequestDto {
  readonly pullRequest: string;
  readonly number: number | null;
}

// The outside change the pattern's search waits on, or that fixed it, and who to credit for it.
export interface PatternOutsideChangeDto {
  readonly pullRequest: string | null;
  readonly number: number | null;
  readonly searchId: string | null;
  readonly liveSince: string;
  readonly says: string;
}

export interface PatternVerdictWaitDto {
  readonly pullRequest: string;
  readonly mergedAt: string;
  readonly verdictBy: string;
  readonly says: string;
}

export interface PatternChangeRunsDto {
  readonly count: number;
  readonly runs: number;
}

export interface PatternChangeVerdictDto {
  readonly pullRequest: string;
  readonly mergedAt: string;
  readonly endedAt: string;
  readonly outcome: ChangeOutcome;
  readonly confidence: ChangeVerdictConfidence;
  readonly counts: 'pattern' | 'station-corrections' | 'station-outcome';
  readonly before: PatternChangeRunsDto | null;
  readonly after: PatternChangeRunsDto | null;
  readonly afterDays: number;
  readonly says: string;
}

export interface PatternHandBackDto {
  readonly at: string;
  readonly taskId: string;
  readonly reason: string;
}

// A pattern a search found: enough to name it and open it.
export interface PatternMatchDto {
  readonly id: string;
  readonly lineId: string;
  readonly summary: string;
  readonly state: PatternState;
}

// Spotlight's verdict on the head of an open pull request of the fix, in the words of the check it posts there.
export interface FixProofDto {
  readonly pullRequest: string;
  readonly head: string;
  readonly kind: FixProofKind;
  readonly conclusion: FixProofConclusion;
  readonly title: string;
  readonly summary: string;
  readonly at: string;
}

// Another pattern of the line filed with this one, because their evidence overlaps.
export interface LinkedPatternDto {
  readonly id: string;
  readonly summary: string;
  readonly state: PatternState;
  // Why it is linked; null for the lead, the pattern the others are linked to.
  readonly reason: string | null;
  readonly lead: boolean;
}

export interface PatternLinkDto {
  readonly patternId: string;
  readonly reason: string;
  readonly at: string;
}

export interface PatternMergeDto {
  readonly summary: string;
  readonly reason: string;
  readonly at: string;
}

interface PatternBaseDto {
  readonly id: string;
  readonly lineId: string;
  readonly key: string;
  readonly summary: string;
  readonly type: PatternType;
  readonly state: PatternState;
  readonly rank: number;
  readonly seen: number;
  readonly tasks: number;
  readonly recentSeen: number;
  readonly recentTasks: number;
  readonly lastSeenAt: string;
  readonly surfacedAt: string | null;
  readonly fixingSince: string | null;
  readonly searchEnd: PatternSearchEndedDto | null;
  readonly searchRefusal: PatternSearchEndDto | null;
  readonly searchBlock: PatternSearchEndDto | null;
  readonly searchPullRequest: PatternSearchPullRequestDto | null;
  readonly configFix: PatternConfigFixDto | null;
  readonly fixRevert: PatternFixRevertDto | null;
  readonly handBack: PatternHandBackDto | null;
  readonly fixProofs: readonly FixProofDto[];
  readonly dismissedUntil: string | null;
  readonly dismissedReason: string | null;
  readonly verdictWait: PatternVerdictWaitDto | null;
  readonly changeVerdict: PatternChangeVerdictDto | null;
  readonly outsideChange: PatternOutsideChangeDto | null;
  readonly route: PatternRouteDto | null;
  readonly filesTo: PatternFilingKind;
  // Why it waits for the team while nothing routes it; null when Spotlight routes it by itself or another reason says why.
  readonly waitingReason: string | null;
  readonly stationIds: readonly string[];
  readonly link: PatternLinkDto | null;
  readonly linked: readonly LinkedPatternDto[];
  // Where its link goes, a task or one station search, and why; null while it is not linked.
  readonly linkRoute: string | null;
  readonly merges: readonly PatternMergeDto[];
}

export interface CorrectionThresholdDto {
  readonly seen: number;
  readonly tasks: number;
  readonly withinDays: number;
}

export interface AddressedCorrectionsDto {
  readonly corrections: number;
  readonly pullRequest: string;
  readonly tasksSince: number;
}

export interface PatternFromCorrectionsDto extends PatternBaseDto {
  readonly source: 'corrections';
  readonly threshold: CorrectionThresholdDto;
  readonly historyCheck: HistoryCheckDto | null;
  readonly fix: RateChangeDto | null;
  readonly addressed: AddressedCorrectionsDto | null;
}

export interface UsageSettlingByRunsDto {
  readonly window: 'runs';
  readonly runs: number;
  readonly needs: number;
  readonly waitingFor: RunsWaitingFor;
  readonly everyRunCountsAt: string;
}

export interface UsageSettlingByTimeDto {
  readonly window: 'time';
  readonly runs: number;
  readonly tasks: number;
  readonly settlesAt: string;
}

export type UsageSettlingDto = UsageSettlingByRunsDto | UsageSettlingByTimeDto;

export interface PatternFromUsageDto extends PatternBaseDto {
  readonly source: 'usage';
  readonly detector: UsageDetector;
  readonly stationId: string;
  readonly finding: UsageFindingDto;
  readonly settling: UsageSettlingDto | null;
}

export type PatternDto = PatternFromCorrectionsDto | PatternFromUsageDto;

export interface CorrectionDto {
  readonly id: string;
  readonly taskId: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly repository: string | null;
  readonly path: string | null;
  readonly lineStart: number | null;
  readonly lineEnd: number | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly at: string;
  readonly checked: CheckOutcome | null;
}

// A correction of a task as its team sees it: counted against its run, or retracted as no fault of the agent's.
export interface TaskCorrectionDto {
  readonly id: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly at: string;
  readonly retracted: boolean;
  // Who last retracted it, and when; null by when a person dismissed its review on GitHub.
  readonly retraction: {
    readonly by: string | null;
    readonly at: string;
  } | null;
  // GitHub never said whether the base moved under its run, so Spotlight stopped asking.
  readonly causeUnknown: boolean;
  // The reader may retract it, or undo that.
  readonly mayChange: boolean;
}

export interface PatternFromCorrectionsDetailDto {
  readonly source: 'corrections';
  readonly pattern: PatternFromCorrectionsDto;
  readonly filingBlock: FilingBlock | null;
  // The reader may dismiss and unlink it.
  readonly mayChange: boolean;
  readonly fixLandedAgain: PatternFixLandedAgainDto | null;
  readonly corrections: readonly CorrectionDto[];
}

export interface PatternFromUsageDetailDto {
  readonly source: 'usage';
  readonly pattern: PatternFromUsageDto;
  readonly filingBlock: FilingBlock | null;
  // The reader may dismiss and unlink it.
  readonly mayChange: boolean;
  readonly fixLandedAgain: PatternFixLandedAgainDto | null;
}

export type PatternDetailDto =
  | PatternFromCorrectionsDetailDto
  | PatternFromUsageDetailDto;

export interface GroupingSpendDto {
  readonly month: string;
  readonly spentUsd: number;
  readonly unpriced: number;
  readonly estimated: number;
  readonly capUsd: number;
  readonly lines: number;
  readonly heldTasks: number;
  readonly heldUntil: string | null;
}

export interface LineMaintenanceDto {
  readonly lineId: string;
  readonly enabled: boolean;
  readonly automatic: boolean;
  readonly searches: boolean;
  readonly maxOpen: number;
  readonly open: number;
  readonly searchMaxOpen: number;
  readonly station: string | null;
  readonly needsStation: boolean;
  readonly stationWarning: string | null;
  readonly stationDelivers: StationDelivers | null;
  readonly measures: MaintenanceMeasures;
  readonly correctionRate: RateChangeDto;
  // Corrections in the last 30 days that no run could take.
  readonly withoutRun: number;
  readonly patterns: readonly PatternDto[];
}

export interface PatternTaskDraftDto {
  readonly title: string;
  readonly description: string;
  readonly stationId: string | null;
  readonly stations: readonly PatternTaskStationDto[];
  readonly addressed: AddressedCorrectionsDto | null;
}

interface PatternTaskStationDto {
  readonly id: string;
  readonly name: string;
  readonly delivers: StationDelivers;
  readonly note: string | null;
}

export interface CheckCorrectionDto {
  readonly id: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly repository: string | null;
  readonly path: string | null;
  readonly lines: { readonly start: number; readonly end: number } | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly uncheckable: CorrectionUncheckable | null;
}

export interface CheckCorrectionsDto {
  readonly patternId: string;
  readonly summary: string;
  readonly setups: Readonly<Record<string, string>>;
  readonly corrections: readonly CheckCorrectionDto[];
}

export interface UsageSweepDto {
  readonly lineId: string;
  readonly sweepDueAt: string;
}

export interface RunDigestsRebuildDto {
  readonly read: number;
  readonly digested: number;
  readonly unreadable: number;
  readonly undigestible: number;
  readonly failed: number;
  readonly next: string | null;
}

export interface LessonEvidenceDto {
  readonly source: LessonSource;
  readonly ref: string;
  readonly at: string;
  readonly proposerVisible: boolean;
  readonly finding: LessonVerdict | null;
  readonly note: string;
}

export interface LessonDto {
  readonly id: string;
  readonly scope: LessonScope;
  readonly kind: LessonKind;
  readonly lineId: string;
  readonly stationId: string | null;
  readonly patternId: string | null;
  readonly failureMode: string;
  readonly component: LessonComponent | null;
  readonly cue: string;
  readonly lesson: string;
  readonly change: {
    readonly candidateId: string;
    readonly hypothesis: string;
    readonly diff: readonly {
      readonly part: string;
      readonly name: string | null;
      readonly kind: 'added' | 'removed' | 'changed';
      readonly was: string | null;
      readonly now: string | null;
    }[];
  } | null;
  readonly evidence: readonly LessonEvidenceDto[];
  readonly verdict: LessonVerdict;
  readonly confidence: LessonConfidence;
  readonly supersededBy: string | null;
  readonly lastEvidenceAt: string;
}
