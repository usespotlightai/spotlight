import {
  amount,
  isCurrencyCode,
  jsonb,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import {
  JUDGE_PROPOSAL_DECLINES,
  JUDGE_PROPOSAL_ORIGINS,
  JUDGE_PROPOSAL_STAGES,
} from '@replays/domain/aggregates/judge-proposal.aggregate';
import { SEARCH_ITERATION_STATES } from '@replays/domain/lifecycles/search-iteration.lifecycle';
import { BASELINE_STATUSES } from '@replays/domain/value-objects/baseline-status';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import { CANDIDATE_KINDS } from '@replays/domain/value-objects/candidate-kind';
import type { GateBar } from '@replays/domain/value-objects/candidate-proof';
import type { CeilingRaisePrimitives } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { ChecksState } from '@replays/domain/value-objects/change-checks.vo';
import type { WantedValue } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import {
  CONFIG_PULL_REQUEST_CLOSE_REASONS,
  CONFIG_PULL_REQUEST_ERRORS,
  CONFIG_PULL_REQUEST_STATES,
} from '@replays/domain/value-objects/config-pull-request-state';
import type { PairOutcome } from '@replays/domain/value-objects/entry-pairing.vo';
import type { FailureCauseKind } from '@replays/domain/value-objects/failure-cause.vo';
import { JUDGE_BUDGET_WAITS } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { JUDGING_FAILURE_CODES } from '@replays/domain/value-objects/judging-failure.vo';
import { PAIR_ORDERS } from '@replays/domain/value-objects/pair-order';
import {
  REFERENCE_QUESTIONS,
  type ReferenceQuestion,
} from '@replays/domain/value-objects/reference-question';
import { REFLECTION_RESULTS } from '@replays/domain/value-objects/reflection-result';
import {
  type ReplayEnding,
  RUN_RESULTS,
} from '@replays/domain/value-objects/replay-ending';
import { REPLAY_RUN_DECISIONS } from '@replays/domain/value-objects/replay-run-decided';
import {
  REPLAY_STATES,
  type ReplayEndState,
} from '@replays/domain/value-objects/replay-state';
import {
  REPLAY_STOP_CAUSES,
  type ReplayStopCause,
} from '@replays/domain/value-objects/replay-stop-cause';
import type { GateStop } from '@replays/domain/value-objects/search-gate.vo';
import { SEARCH_ITERATION_KINDS } from '@replays/domain/value-objects/search-iteration.vo';
import { SEARCH_OBJECTIVES } from '@replays/domain/value-objects/search-objective';
import type { SearchPickDecline } from '@replays/domain/value-objects/search-pick';
import {
  SEARCH_SKIP_REASONS,
  type SearchSkipReason,
} from '@replays/domain/value-objects/search-skip-reason';
import { SEARCH_STATES } from '@replays/domain/value-objects/search-state';
import { SEARCH_STOP_REASONS } from '@replays/domain/value-objects/search-stop-reason';
import { SEARCH_TRIGGERS } from '@replays/domain/value-objects/search-trigger';
import { SENT_BACK_MEASURES } from '@replays/domain/value-objects/sent-back-measure';
import { UNREPLAYABLE_REASONS } from '@replays/domain/value-objects/unreplayable-reason';
import type { UnusedPart } from '@replays/domain/value-objects/unused-part';
import type {
  StoredAddedClaim,
  StoredCalibrationFigures,
  StoredClaimEffect,
  StoredHardenedClaim,
  StoredKeptClaim,
  StoredProposalMark,
  StoredRemovedClaim,
  StoredLoosenedClaim,
  StoredSelfAgreement,
  StoredTightenedClaim,
} from '@replays/infrastructure/persistence/drizzle/schemas/judge-proposal.stored';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const replayState = pgEnum('replay_state', REPLAY_STATES);
export const referenceQuestion = pgEnum(
  'reference_question',
  REFERENCE_QUESTIONS,
);
export const replayStopCause = pgEnum('replay_stop_cause', REPLAY_STOP_CAUSES);
export const unreplayableReason = pgEnum(
  'unreplayable_reason',
  UNREPLAYABLE_REASONS,
);

export interface StoredHidingFinding {
  readonly kind: string;
  readonly verdict: string;
  readonly field: string;
  readonly quote: string;
}

export const replayCandidateKind = pgEnum(
  'replay_candidate_kind',
  CANDIDATE_KINDS,
);

export const replayRunResult = pgEnum('replay_run_result', RUN_RESULTS);

export const replaySearchState = pgEnum('replay_search_state', SEARCH_STATES);

export const replaySearchStopReason = pgEnum(
  'replay_search_stop_reason',
  SEARCH_STOP_REASONS,
);

export const replaySearchObjective = pgEnum(
  'replay_search_objective',
  SEARCH_OBJECTIVES,
);

export const replaySearchTrigger = pgEnum(
  'replay_search_trigger',
  SEARCH_TRIGGERS,
);

export const searchSkipReason = pgEnum(
  'search_skip_reason',
  SEARCH_SKIP_REASONS,
);

interface StoredPatternGate {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly pValue: number;
  readonly candidates: number;
  readonly alpha: number;
  readonly passes: boolean;
  readonly searchedDrop: number | null;
  readonly heldOutDrop: number | null;
  readonly fitted: boolean;
  readonly bar?: GateBar;
  readonly stationWide?: boolean;
}

interface StoredCatastropheBound {
  readonly margin: number;
  readonly discordance: number;
  readonly assumed?: true;
  readonly nullVariance: number;
  readonly needed: number;
  readonly tasks: number;
  readonly loss: number | null;
  readonly bound: number | null;
  readonly verdict: 'held' | 'broken' | 'underpowered';
}

export type StoredRegressionLimit =
  | { readonly kind: 'written'; readonly max: number }
  | {
      readonly kind: 'noise';
      readonly max: number;
      readonly tasks: number;
      readonly discordance: number;
    };

export interface StoredCandidateProof {
  readonly candidateId: string;
  readonly pattern: StoredPatternGate | null;
  readonly control: StoredCatastropheBound;
  readonly regressionLimit?: StoredRegressionLimit | null;
}

export type StoredSearchPick = (
  | {
      readonly outcome: 'picked';
      readonly candidateId: string;
      readonly forCanary?: boolean;
      readonly controlUntold?: boolean;
    }
  | {
      readonly outcome: 'declined';
      readonly reason: SearchPickDecline;
      readonly compared?: number;
      // Absent on picks kept before R11-P3-25.
      readonly leftToAPerson?: string;
    }
) & {
  readonly proofs?: readonly StoredCandidateProof[];
  // Absent on picks kept before R11-P1-105.
  readonly decidedAt?: string;
  readonly repicked?: boolean;
  readonly repickFailure?: {
    readonly since: string;
    readonly lastingSince?: string;
    readonly last: string;
  };
};

export const replaySearchIterationState = pgEnum(
  'replay_search_iteration_state',
  SEARCH_ITERATION_STATES,
);

export const replaySearchReflectionResult = pgEnum(
  'replay_search_reflection_result',
  REFLECTION_RESULTS,
);

export const replaySearchIterationKind = pgEnum(
  'replay_search_iteration_kind',
  SEARCH_ITERATION_KINDS,
);

export interface StoredStationChange {
  readonly part: string;
  readonly name: string | null;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly was: string | null;
  readonly now: string | null;
}

export interface StoredModelSpent {
  readonly spends: readonly {
    readonly amount: number;
    readonly currency: string;
  }[];
  readonly unpriced: number;
}

export interface StoredEntryChecks {
  readonly state: string;
  readonly failedAt: readonly string[];
  readonly why: string | null;
}

export interface StoredSkippedHook {
  readonly hook: string;
  readonly because: string;
}

export interface StoredRetriedRun {
  readonly run: string;
  readonly spent: StoredModelSpent;
}

export interface StoredPassRule {
  readonly claims: number;
  readonly matchedRuns: number;
  readonly claimsMet: readonly number[];
  readonly passThreshold: number | null;
  readonly succeededAtThreshold: number | null;
}

export interface StoredEntryReason {
  readonly code: string;
  readonly detail: string | null;
  readonly steps: readonly number[];
  readonly hunks: readonly string[];
}

export interface StoredEntryVerdict {
  readonly reference: boolean;
  readonly claimResults: readonly boolean[];
  /** Absent on verdicts stored before claims could be inapplicable. */
  readonly inapplicable?: readonly number[];
  readonly claims: readonly string[];
  readonly passThreshold: number;
  /** Absent where no claim must hold, as on verdicts stored before claims could. */
  readonly mustHold?: readonly string[];
  readonly model: string;
  readonly reasons: readonly {
    readonly text: string;
    readonly steps: readonly number[];
    readonly hunks: readonly string[];
    readonly claim: number | null;
  }[];
  readonly guidance: string | null;
  /** Absent on verdicts judged before Spotlight kept which reference question they answered. */
  readonly question?: ReferenceQuestion;
}

export interface StoredEntryPairing {
  readonly otherRunId: string;
  readonly verdict: {
    readonly outcome: string;
    readonly model: string;
    readonly passes: readonly {
      readonly ownShownFirst: boolean;
      readonly outcome: string;
      readonly reasons: readonly {
        readonly text: string;
        readonly ownHunks: readonly string[];
        readonly theirHunks: readonly string[];
        readonly ownSteps?: readonly number[];
        readonly theirSteps?: readonly number[];
      }[];
    }[];
  } | null;
  readonly unpaired: string | null;
}

export interface StoredEntryJudging {
  readonly verdict: StoredEntryVerdict | null;
  readonly unjudged: string | null;
}

export interface StoredPlannedLine {
  readonly repositories: readonly Readonly<Record<string, unknown>>[];
}

export interface StoredReplayedHook {
  readonly key: string;
  readonly definition: Readonly<Record<string, unknown>> | null;
  readonly removed: boolean;
}

export interface StoredPlannedMemorySet {
  readonly line: string | null;
  readonly station: string | null;
  readonly files: Readonly<Record<string, string>> | null;
}

export interface StoredSplitEntry {
  readonly runId: string;
  readonly taskId: string;
}

export interface StoredSearchPlan {
  readonly iterations: number;
  readonly perIteration: number;
}

export interface StoredSplit {
  readonly searched: readonly StoredSplitEntry[];
  readonly heldOut: readonly StoredSplitEntry[];
}

export interface StoredSearchReplay {
  readonly replayId: string;
  readonly started: boolean;
  readonly end: ReplayEndState | null;
  readonly spent: number | null;
  readonly unpriced: number;
  readonly measured?: number;
  readonly ceiling?: number | null;
}

export interface StoredSearchProposal {
  readonly candidateId: string;
  readonly name: string;
  readonly replay: StoredSearchReplay;
  readonly improved: boolean | null;
  readonly requestedBy: string | null;
}

export interface StoredSearchRequest {
  readonly candidateId: string;
  readonly name: string;
  readonly requestedBy: string;
}

export interface StoredSearchAsk {
  readonly id: string;
  readonly name: string;
  readonly hypothesis: string;
  // Null when Spotlight asked by itself.
  readonly requestedBy: string | null;
  readonly from: number;
}

// What a search's seed reading lacked when it stopped the search uncalibrated.
export type StoredCalibrationLack =
  | {
      readonly kind: 'paired' | 'sent-back';
      readonly read: number;
      readonly needed: number;
      readonly set: StoredSetShortfall | null;
      readonly ceilingReached?: true;
    }
  | {
      readonly kind: 'sides';
      readonly accepted: number;
      readonly sentBack: number;
      readonly needed: number;
      readonly set: StoredSetShortfall | null;
      readonly ceilingReached?: true;
    }
  | {
      readonly kind: 'off-live';
      readonly misses: readonly {
        readonly figure: 'success' | 'sent-back' | 'discordance';
        readonly count: number;
        readonly of: number;
        readonly bar: number;
      }[];
    };

// What the replay set lacked, so only more decided work helped.
type StoredSetShortfall =
  | { readonly lack: 'tasks' | 'sent-back'; readonly more: number }
  | { readonly lack: 'sides' };

export interface StoredPatternAim {
  readonly code: string;
  readonly shows: string;
  readonly gate: 'yes' | 'conditional' | 'no';
  readonly tasks: readonly string[];
  readonly runs: readonly { readonly runId: string; readonly taskId: string }[];
  // Absent on aims kept before a search could propose for a canary.
  readonly proof?: 'replay' | 'canary';
  // Absent on aims kept before DOP-16.
  readonly unused?: readonly UnusedPart[];
  // Only on aims written by code from before R11-P3-25 during its deploy, after the migration rewrote the rest.
  readonly unusedSkills?: readonly string[];
  readonly recent?: { readonly tasks: number; readonly days: number } | null;
  readonly countsToolErrors?: boolean;
  // Absent on aims kept before a pattern of corrections could be searched for.
  readonly claim?: string | null;
  // Absent on aims kept before R11-P1-78, whose searches mark their claim twice.
  readonly claimMarks?: 1 | 2;
  // Absent on aims kept before DOP-59.
  readonly quiet?: boolean;
  // Absent on aims kept before R11-P2-61.
  readonly replaysUntrusted?: boolean;
  // Absent on aims kept before R11-P2-75.
  readonly lowersCost?: boolean;
  readonly ladder?: readonly string[];
  readonly reproduction: {
    readonly tasks: number;
    readonly shown: number;
    readonly scored: number;
    readonly otherShown: number;
    readonly otherScored: number;
    // Absent on reproductions kept before DOP-52.
    readonly otherTasks?: number;
    // Absent on reproductions kept before R9.
    readonly unstarted?: number;
  } | null;
}

export interface StoredGateTask {
  readonly taskId: string;
  readonly runId: string;
  readonly at: string;
}

export interface StoredSearchGate {
  readonly needed: number;
  readonly waitDays: number;
  readonly from: string | null;
  readonly tasks: readonly StoredGateTask[];
  readonly seed: StoredSearchReplay | null;
  readonly replays: readonly StoredHeldOutReplay[];
  readonly closed?: boolean;
  // Absent on gates kept before a finished search's gate could be stopped.
  readonly stoppedFor?: GateStop | null;
  readonly keep?: readonly string[];
  readonly earlier?: StoredSearchGate | null;
  readonly probe?: {
    readonly tasks: readonly StoredGateTask[];
    readonly replay: StoredSearchReplay;
    readonly everyRepeat: boolean | null;
  } | null;
}

export interface StoredReflectedTask {
  readonly taskId: string;
  readonly originalRunId: string;
  readonly replayRunId: string;
}

export interface StoredFailureCause extends StoredReflectedTask {
  readonly cause: FailureCauseKind;
  readonly evidence: string;
  readonly suggestion: string | null;
  readonly recordedAt: string;
}

export interface StoredHeldOutReplay {
  readonly candidateId: string;
  readonly replay: StoredSearchReplay;
}

interface StoredMoney {
  readonly amount: number;
  readonly currency: string;
}

export interface StoredOutcomeChecks {
  readonly state: ChecksState;
  readonly pending: boolean;
}

export interface StoredOutcomeEntry {
  readonly position: number;
  readonly original: string;
  readonly taskId: string;
  readonly repeat: number;
  readonly run: string | null;
  readonly hasEnded: boolean;
  readonly ending: ReplayEnding | null;
  readonly concluded: boolean;
  readonly succeeded: boolean | null;
  readonly reasons: readonly StoredEntryReason[];
  readonly measures: {
    readonly steps: number | null;
    // Absent in outcomes stored before errors were counted.
    readonly errors?: number | null;
    readonly ms: number | null;
    readonly harnessCost: StoredMoney | null;
    readonly meteredCalls: number;
    readonly meteredCost: StoredMoney | null;
    readonly tokens: number | null;
  } | null;
  readonly verdict: { readonly value: number } | null;
  readonly pair: PairOutcome | null;
  readonly secondJudging: { readonly pending: boolean } | null;
  readonly judgeAgreed: boolean | null;
  // Absent in outcomes stored before a search could aim at a judged claim.
  readonly claimShown?: boolean | null;
  readonly claimMarking?: boolean;
  readonly checks: StoredOutcomeChecks | null;
  readonly recheck: StoredOutcomeChecks | null;
  readonly checksFlipped: boolean | null;
  readonly spent: StoredModelSpent;
}

export interface StoredReplayOutcome {
  readonly repeats: number;
  // Why Spotlight stopped it; absent on outcomes stored before judge-changed stops.
  readonly stoppedBecause?: ReplayStopCause | null;
  readonly calibration: boolean;
  readonly rubricVersion: string | null;
  readonly currency: string;
  readonly runSubset: readonly string[] | null;
  readonly referenceReplayId: string | null;
  readonly pairwiseReferenceId: string | null;
  readonly originals: readonly string[];
  readonly entries: readonly StoredOutcomeEntry[];
}

export interface StoredSetRefresh {
  readonly at: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export interface StoredDroppedRun {
  readonly runId: string;
  readonly at: string;
}

export const replaySet = pgTable(
  'replay_set',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    createdAt: timestamptz('created_at').notNull(),
    refreshedAt: timestamptz('refreshed_at'),
    lastRefresh: jsonb('last_refresh').$type<StoredSetRefresh>(),
    // How often its refresh has failed in a row, and when it may try again.
    failedRefreshes: integer('failed_refreshes').notNull().default(0),
    refreshRetryAt: timestamptz('refresh_retry_at'),
    stationGoneAt: timestamptz('station_gone_at'),
    dropped: jsonb('dropped')
      .$type<readonly StoredDroppedRun[]>()
      .notNull()
      .default([]),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('replay_set_station_idx').on(table.stationId),
    index('replay_set_team_idx').on(table.teamId),
    index('replay_set_line_idx').on(table.lineId),
    index('replay_set_refreshed_at_idx').on(table.refreshedAt),
    check(
      'replay_set_failed_refreshes_whole',
      sql`(${table.failedRefreshes} = 0) = (${table.refreshRetryAt} is null) and ${table.failedRefreshes} >= 0`,
    ),
  ],
);

export const replaySetEntry = pgTable(
  'replay_set_entry',
  {
    setId: text('set_id')
      .notNull()
      .references(() => replaySet.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    taskId: text('task_id').notNull(),
    endedAt: timestamptz('ended_at').notNull(),
    addedAt: timestamptz('added_at').notNull(),
    referenceRunId: text('reference_run_id').notNull(),
    referenceStacks: text('reference_stacks').array().notNull(),
    // Null until a refresh resolves the reference again.
    referenceQuestion: referenceQuestion('reference_question'),
  },
  (table) => [primaryKey({ columns: [table.setId, table.runId] })],
);

export const replayCandidate = pgTable(
  'replay_candidate',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    teamKey: text('team_key').notNull(),
    lineKey: text('line_key').notNull(),
    stationKey: text('station_key').notNull(),
    name: text('name').notNull(),
    kind: replayCandidateKind('kind').notNull(),
    station: jsonb('station').$type<Record<string, unknown>>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    behaviourHash: text('behaviour_hash').notNull(),
    scoringHash: text('scoring_hash').notNull(),
    lineFields: jsonb('line_fields').$type<StoredPlannedLine>(),
    plannedHooks: jsonb('planned_hooks')
      .$type<StoredReplayedHook[]>()
      .notNull()
      .default([]),
    plannedMemories: jsonb('planned_memories')
      .$type<StoredPlannedMemorySet[]>()
      .notNull()
      .default([]),
    checksChanges: boolean('checks_changes').notNull(),
    claims: jsonb('claims').$type<string[]>().notNull(),
    passThreshold: doublePrecision('pass_threshold').notNull(),
    mustHold: jsonb('must_hold').$type<string[]>().notNull().default([]),
    rubricVersion: text('rubric_version'),
    changedFrom: text('changed_from').notNull(),
    changes: jsonb('changes').$type<StoredStationChange[]>().notNull(),
    searchId: text('search_id'),
    iteration: integer('iteration'),
    hypothesis: text('hypothesis'),
    hiding: jsonb('hiding')
      .$type<StoredHidingFinding[]>()
      .notNull()
      .default([]),
    referenceCommit: text('reference_commit'),
    referencePullRequest: integer('reference_pull_request'),
    createdAt: timestamptz('created_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('replay_candidate_station_idx').on(table.stationId),
    index('replay_candidate_team_idx').on(table.teamId),
    index('replay_candidate_search_idx').on(table.searchId),
  ],
);

export const replay = pgTable(
  'replay',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    setId: text('set_id').notNull(),
    candidateId: text('candidate_id').notNull(),
    liveCandidate: boolean('live_candidate').notNull(),
    baseline: boolean('baseline').notNull(),
    takesPairings: boolean('takes_pairings').notNull(),
    checked: boolean('checked').notNull(),
    rubricVersion: text('rubric_version'),
    scoringHash: text('scoring_hash').notNull(),
    // The team judge the replay was started under, whose verdicts alone count for it; null before team judges.
    judgedBy: text('judged_by'),
    ceilingAmount: amount('ceiling_amount').notNull(),
    ceilingCurrency: text('ceiling_currency').notNull(),
    // The part of the ceiling kept for judging its runs, in its currency (R10-21).
    judgingAmount: amount('judging_amount').notNull().default(0),
    unpricedRate: doublePrecision('unpriced_rate'),
    plannedRate: doublePrecision('planned_rate'),
    runSubset: jsonb('run_subset').$type<string[]>(),
    answers:
      jsonb('answers').$type<
        { run: string; answer: 'accepted' | 'sent-back' }[]
      >(),
    repeats: integer('repeats').notNull(),
    calibration: boolean('calibration').notNull().default(false),
    referenceReplayId: text('reference_replay_id'),
    pairwiseReferenceId: text('pairwise_reference_id'),
    searchId: text('search_id'),
    patternClaim: text('pattern_claim'),
    // How many judge sessions mark the pattern claim on each run; null on replays started before R11-P1-78, which marked it twice.
    claimMarks: integer('claim_marks'),
    growsReplayId: text('grows_replay_id'),
    state: replayState('state').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    endedAt: timestamptz('ended_at'),
    // When a calibration paused at its ceiling; set only while it is paused.
    pausedAt: timestamptz('paused_at'),
    stoppedAt: timestamptz('stopped_at'),
    stoppedBecause: replayStopCause('stopped_because'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'replay_ceiling_currency_code',
      isCurrencyCode(table.ceilingCurrency),
    ),
    check(
      'replay_claim_marks',
      sql`${table.claimMarks} IS NULL OR (${table.claimMarks} IN (1, 2) AND ${table.patternClaim} IS NOT NULL)`,
    ),
    index('replay_set_idx').on(table.setId),
    index('replay_candidate_idx').on(table.candidateId),
    index('replay_team_state_idx').on(table.teamId, table.state),
    index('replay_team_started_idx').on(table.teamId, table.startedAt),
    index('replay_search_idx').on(table.searchId),
    index('replay_pairwise_reference_idx').on(table.pairwiseReferenceId),
  ],
);

export const replayEntry = pgTable(
  'replay_entry',
  {
    replayId: text('replay_id')
      .notNull()
      .references(() => replay.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    originalRunId: text('original_run_id').notNull(),
    taskId: text('task_id').notNull(),
    repeat: integer('repeat').notNull(),
    runId: text('run_id'),
    pool: text('pool').notNull(),
    slot: integer('slot'),
    queued: boolean('queued').notNull().default(false),
    fingerprint: text('fingerprint'),
    queueAttempts: integer('queue_attempts').notNull().default(0),
    unreplayableReason: unreplayableReason('unreplayable_reason'),
    notRun: boolean('not_run').notNull().default(false),
    waiting: boolean('waiting').notNull(),
    occupying: boolean('occupying').notNull(),
    unconfirmed: boolean('unconfirmed').notNull(),
    result: replayRunResult('result'),
    failure: text('failure'),
    stopped: boolean('stopped'),
    asked: boolean('asked'),
    next: text('next'),
    endedAt: timestamptz('ended_at'),
    measured: boolean('measured').notNull().default(false),
    ms: doublePrecision('ms'),
    steps: integer('steps'),
    errors: integer('errors'),
    changedLines: integer('changed_lines'),
    harnessCostAmount: amount('harness_cost_amount'),
    harnessCostCurrency: text('harness_cost_currency'),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    meteredCalls: integer('metered_calls').notNull().default(0),
    meteredInputTokens: bigint('metered_input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredOutputTokens: bigint('metered_output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredCostAmount: amount('metered_cost_amount'),
    meteredCostCurrency: text('metered_cost_currency'),
    runSpent: jsonb('run_spent').$type<StoredModelSpent>(),
    checks: jsonb('checks').$type<StoredEntryChecks>(),
    generationSpent: jsonb('generation_spent').$type<StoredModelSpent>(),
    judging: jsonb('judging').$type<StoredEntryJudging>(),
    succeeded: boolean('succeeded'),
    reasons: jsonb('reasons')
      .$type<StoredEntryReason[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    secondJudging: jsonb('second_judging').$type<StoredEntryJudging>(),
    claimJudgings: jsonb('claim_judgings')
      .$type<StoredEntryJudging[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    recheck: jsonb('recheck').$type<StoredEntryChecks>(),
    pairing: jsonb('pairing').$type<StoredEntryPairing>(),
    skippedHooks: jsonb('skipped_hooks')
      .$type<StoredSkippedHook[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    skippedHooksAttempt: integer('skipped_hooks_attempt').notNull().default(0),
    retriedRuns: jsonb('retried_runs')
      .$type<StoredRetriedRun[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    dueAt: timestamptz('due_at'),
  },
  (table) => [
    check('replay_entry_position_not_negative', sql`${table.position} >= 0`),
    check(
      'replay_entry_queue_attempts_not_negative',
      sql`${table.queueAttempts} >= 0`,
    ),
    check(
      'replay_entry_harness_cost_currency_code',
      isCurrencyCode(table.harnessCostCurrency),
    ),
    check(
      'replay_entry_metered_cost_currency_code',
      isCurrencyCode(table.meteredCostCurrency),
    ),
    check(
      'replay_entry_metered_cost_paired',
      sql`(${table.meteredCostAmount} is null) = (${table.meteredCostCurrency} is null)`,
    ),

    primaryKey({ columns: [table.replayId, table.position] }),
    uniqueIndex('replay_entry_run_idx').on(table.runId),
    uniqueIndex('replay_entry_slot_idx')
      .on(table.pool, table.slot)
      .where(sql`${table.occupying}`),
  ],
);

export const replayOutcome = pgTable(
  'replay_outcome',
  {
    replayId: text('replay_id')
      .primaryKey()
      .references(() => replay.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    setId: text('set_id').notNull(),
    candidateId: text('candidate_id').notNull(),
    searchId: text('search_id'),
    state: replayState('state').notNull(),
    servesAsBaseline: boolean('serves_as_baseline').notNull(),
    healthSampleGroup: text('health_sample_group'),
    sampledAt: timestamptz('sampled_at').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    endedAt: timestamptz('ended_at'),
    outcome: jsonb('outcome').$type<StoredReplayOutcome>().notNull(),
  },
  (table) => [
    index('replay_outcome_team_started_idx').on(table.teamId, table.startedAt),
    index('replay_outcome_set_baseline_idx')
      .on(table.setId, table.startedAt)
      .where(sql`${table.servesAsBaseline}`),
    index('replay_outcome_set_health_sample_idx')
      .on(table.setId, table.healthSampleGroup, table.sampledAt)
      .where(sql`${table.healthSampleGroup} is not null`),
    index('replay_outcome_search_idx').on(table.searchId),
  ],
);

export const replaySearch = pgTable(
  'replay_search',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    setId: text('set_id').notNull(),
    harness: text('harness'),
    model: text('model'),
    effort: text('effort'),
    iterations: integer('iterations').notNull(),
    perIteration: integer('per_iteration').notNull(),
    // The larger plan its policy asked for, when its month sized it down (R11-P3-31).
    sizedFrom: jsonb('sized_from').$type<StoredSearchPlan>(),
    ceilingAmount: amount('ceiling_amount').notNull(),
    ceilingCurrency: text('ceiling_currency').notNull(),
    // The part of the ceiling kept for judging its runs, in its currency (R10-21).
    judgingAmount: amount('judging_amount').notNull().default(0),
    concurrency: integer('concurrency').notNull(),
    repeats: integer('repeats').notNull(),
    agentRuns: boolean('agent_runs').notNull(),
    objective: replaySearchObjective('objective').notNull(),
    keep: jsonb('keep')
      .$type<readonly SearchableField[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    aim: jsonb('aim').$type<StoredPatternAim>(),
    gate: jsonb('gate').$type<StoredSearchGate>(),
    split: jsonb('split').$type<StoredSplit>().notNull(),
    calibrates: boolean('calibrates').notNull(),
    seedCandidateId: text('seed_candidate_id').notNull(),
    seedFingerprint: text('seed_fingerprint').notNull(),
    seedReplay: jsonb('seed_replay').$type<StoredSearchReplay>().notNull(),
    seedCalibrationLack: jsonb(
      'seed_calibration_lack',
    ).$type<StoredCalibrationLack>(),
    requests: jsonb('requests')
      .$type<StoredSearchRequest[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    droppedRequests: jsonb('dropped_requests')
      .$type<StoredSearchRequest[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    asks: jsonb('asks')
      .$type<StoredSearchAsk[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    heldOut: jsonb('held_out')
      .$type<StoredHeldOutReplay[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    state: replaySearchState('state').notNull(),
    stopReason: replaySearchStopReason('stop_reason'),
    trigger: replaySearchTrigger('trigger').notNull(),
    pick: jsonb('pick').$type<StoredSearchPick>(),
    awaitsReplays: boolean('awaits_replays').notNull(),
    awaitsAgentSpend: boolean('awaits_agent_spend').notNull(),
    active: boolean('active').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    endedAt: timestamptz('ended_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'replay_search_ceiling_currency_code',
      isCurrencyCode(table.ceilingCurrency),
    ),
    index('replay_search_team_idx').on(table.teamId),
    index('replay_search_set_idx').on(table.setId),
    index('replay_search_line_started_idx').on(table.lineId, table.startedAt),
    // The searches of a station: its newest, and the picks that wait for another config pull request (R11-P1-105).
    index('replay_search_station_started_idx').on(
      table.stationId,
      table.startedAt,
    ),
    uniqueIndex('replay_search_active_idx')
      .on(table.stationId)
      .where(sql`${table.active}`),
  ],
);

export const replaySearchIteration = pgTable(
  'replay_search_iteration',
  {
    searchId: text('search_id')
      .notNull()
      .references(() => replaySearch.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    runId: text('run_id'),
    kind: replaySearchIterationKind('kind').notNull(),
    state: replaySearchIterationState('state').notNull(),
    proposals: jsonb('proposals')
      .$type<StoredSearchProposal[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    attempts: integer('attempts').notNull().default(0),
    unwritable: text('unwritable'),
    agentSpent: jsonb('agent_spent').$type<StoredModelSpent>(),
    incumbent: text('incumbent'),
    result: replaySearchReflectionResult('result'),
    reflectedOn: jsonb('reflected_on')
      .$type<StoredReflectedTask[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    causes: jsonb('causes')
      .$type<StoredFailureCause[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (table) => [
    check(
      'replay_search_iteration_attempts_not_negative',
      sql`${table.attempts} >= 0`,
    ),
    primaryKey({ columns: [table.searchId, table.number] }),
    uniqueIndex('replay_search_iteration_run_idx').on(table.runId),
  ],
);

export const replayCheckBaseline = pgEnum(
  'replay_check_baseline',
  BASELINE_STATUSES,
);

export interface ReusedReplaysRow {
  readonly seed: string;
  readonly parts: readonly {
    readonly replayId: string;
    readonly runs: readonly string[];
  }[];
}

export const replayCheck = pgTable(
  'replay_check',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    stationKey: text('station_key').notNull(),
    setId: text('set_id').notNull(),
    setEntries: text('set_entries').notNull(),
    attempt: integer('attempt').notNull(),
    candidateId: text('candidate_id').notNull(),
    replayId: text('replay_id'),
    reused: jsonb('reused').$type<ReusedReplaysRow>(),
    referenceCommit: text('reference_commit'),
    referencePullRequest: integer('reference_pull_request'),
    liveFingerprint: text('live_fingerprint').notNull(),
    candidateFingerprint: text('candidate_fingerprint').notNull(),
    liveBehaviour: text('live_behaviour').notNull(),
    liveScoring: text('live_scoring').notNull(),
    candidateBehaviour: text('candidate_behaviour').notNull(),
    candidateScoring: text('candidate_scoring').notNull(),
    change: text('change').notNull(),
    maxRegressions: integer('max_regressions').notNull(),
    minGain: doublePrecision('min_gain').notNull(),
    ceilingAmount: amount('ceiling_amount').notNull(),
    ceilingCurrency: text('ceiling_currency').notNull(),
    // Whether the ceiling was sized from the check's plan, as the line leaves it out.
    ceilingSized: boolean('ceiling_sized').notNull().default(false),
    repeats: integer('repeats').notNull(),
    scoringPinnedToLive: jsonb('scoring_pinned_to_live')
      .$type<string[]>()
      .notNull(),
    baseline: replayCheckBaseline('baseline').notNull(),
    // The pattern the checked pull request fixes, when a maintenance task opened it: its tasks and per-run signal.
    aim: jsonb('aim').$type<StoredPatternAim>(),
    stoppedAt: timestamptz('stopped_at'),
    supersededAt: timestamptz('superseded_at'),
    createdAt: timestamptz('created_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'replay_check_ceiling_currency_code',
      isCurrencyCode(table.ceilingCurrency),
    ),
    index('replay_check_team_idx').on(table.teamId),
    index('replay_check_awaiting_idx')
      .on(table.createdAt)
      .where(sql`${table.baseline} = 'awaiting'`),
    index('replay_check_set_idx').on(table.setId),
    uniqueIndex('replay_check_attempt_idx').on(
      table.stationId,
      table.change,
      table.attempt,
    ),
  ],
);

export const configPullRequestState = pgEnum(
  'config_pull_request_state',
  CONFIG_PULL_REQUEST_STATES,
);

export const configPullRequestError = pgEnum(
  'config_pull_request_error',
  CONFIG_PULL_REQUEST_ERRORS,
);

export const configPullRequestCloseReason = pgEnum(
  'config_pull_request_close_reason',
  CONFIG_PULL_REQUEST_CLOSE_REASONS,
);

export const configPullRequest = pgTable(
  'config_pull_request',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    // A search's pick, a judge proposal's claims, a raised ceiling, or the revert of a pick.
    searchId: text('search_id'),
    candidateId: text('candidate_id'),
    judgeProposalId: text('judge_proposal_id'),
    ceilingRaise: jsonb('ceiling_raise').$type<CeilingRaisePrimitives>(),
    revertsId: text('reverts_id'),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    stationKey: text('station_key').notNull(),
    candidateName: text('candidate_name').notNull(),
    repository: text('repository'),
    path: text('path'),
    branch: text('branch').notNull(),
    state: configPullRequestState('state').notNull(),
    open: boolean('open').notNull(),
    url: text('url'),
    number: integer('number'),
    hostId: bigint('host_id', { mode: 'number' }),
    basedOn: text('based_on'),
    proposing: text('proposing'),
    checkedAt: timestamptz('checked_at'),
    // When it last closed, merged or reopened on the code host.
    stateAt: timestamptz('state_at'),
    closedBecause: configPullRequestCloseReason('closed_because'),
    // For one Spotlight closes as stale: the fields it writes that the live config moved on from.
    movedFields: jsonb('moved_fields').$type<readonly string[]>(),
    closeFailureCode: configPullRequestError('close_failure_code'),
    closeFailureMessage: text('close_failure_message'),
    errorCode: configPullRequestError('error_code'),
    errorMessage: text('error_message'),
    errorAttribute: text('error_attribute'),
    errorExpression: text('error_expression'),
    errorWanted: jsonb('error_wanted').$type<WantedValue>(),
    retries: integer('retries').notNull(),
    lastCommit: text('last_commit'),
    // The files that its commit adds to the repository for the station; null when there are none.
    madeFiles: jsonb('made_files').$type<readonly string[]>(),
    canaryRoute: jsonb('canary_route').$type<CanaryRoute>(),
    dueAt: timestamptz('due_at'),
    blockedSince: timestamptz('blocked_since'),
    // Once merged: when, when the station first ran the proposed config, and when and how it was undone (reverted_by is null when an apply brought back the config it was based on).
    mergedAt: timestamptz('merged_at'),
    appliedAt: timestamptz('applied_at'),
    revertedAt: timestamptz('reverted_at'),
    revertedBy: text('reverted_by'),
    revertReason: text('revert_reason'),
    createdAt: timestamptz('created_at').notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'config_pull_request_retries_not_negative',
      sql`${table.retries} >= 0`,
    ),
    check(
      'config_pull_request_origin',
      sql`(${table.searchId} is not null and ${table.candidateId} is not null and ${table.judgeProposalId} is null and ${table.ceilingRaise} is null and ${table.revertsId} is null) or (${table.searchId} is null and ${table.candidateId} is null and ${table.judgeProposalId} is not null and ${table.ceilingRaise} is null and ${table.revertsId} is null) or (${table.searchId} is null and ${table.candidateId} is null and ${table.judgeProposalId} is null and ${table.ceilingRaise} is not null and ${table.revertsId} is null) or (${table.searchId} is null and ${table.candidateId} is null and ${table.judgeProposalId} is null and ${table.ceilingRaise} is null and ${table.revertsId} is not null)`,
    ),
    check(
      'config_pull_request_merge_followed',
      sql`(${table.state} = 'merged') = (${table.mergedAt} is not null) and (${table.state} = 'merged' or (${table.appliedAt} is null and ${table.revertedAt} is null)) and (${table.revertedAt} is not null or (${table.revertedBy} is null and ${table.revertReason} is null))`,
    ),
    uniqueIndex('config_pull_request_candidate_idx').on(
      table.searchId,
      table.candidateId,
    ),
    uniqueIndex('config_pull_request_judge_proposal_idx').on(
      table.judgeProposalId,
    ),
    // A pick is reverted by one pull request at most.
    uniqueIndex('config_pull_request_reverts_idx').on(table.revertsId),
    index('config_pull_request_team_idx').on(table.teamId),
    index('config_pull_request_station_idx').on(table.stationId),
    uniqueIndex('config_pull_request_host_idx').on(
      table.workspaceId,
      table.hostId,
    ),
    uniqueIndex('config_pull_request_number_idx').on(
      table.workspaceId,
      sql`lower(${table.repository})`,
      table.number,
    ),
    uniqueIndex('config_pull_request_open_station_idx')
      .on(table.stationId)
      .where(sql`${table.open}`),
    index('config_pull_request_merged_line_idx')
      .on(table.lineId)
      .where(sql`${table.state} = 'merged' and ${table.revertedAt} is null`),
    index('config_pull_request_check_idx')
      .on(table.checkedAt)
      .where(sql`${table.state} = 'opened'`),
    index('config_pull_request_due_idx')
      .on(table.state, table.dueAt)
      // Only a pull request due to be tried has a due time: opening, blocked or closing.
      .where(sql`${table.dueAt} is not null`),
  ],
);

export const stationSearchSchedule = pgTable(
  'station_search_schedule',
  {
    stationId: text('station_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    setId: text('set_id').notNull(),
    lastStartedAt: timestamptz('last_started_at'),
    lastSkipReason: searchSkipReason('last_skip_reason'),
    lastSkipAt: timestamptz('last_skip_at'),
    lastSkipRaise: jsonb('last_skip_raise').$type<CeilingRaisePrimitives>(),
    searchedTasks: jsonb('searched_tasks').$type<string[]>().notNull(),
    alertPendingSince: timestamptz('alert_pending_since'),
    rejected: jsonb('rejected').$type<string[]>().notNull(),
    rejectedAgainst: text('rejected_against'),
    lastRejectedAt: timestamptz('last_rejected_at'),
    lastImprovedAt: timestamptz('last_improved_at'),
    requestDay: text('request_day'),
    requests: jsonb('requests').$type<string[]>().notNull(),
    pendingSteps: jsonb('pending_steps')
      .$type<StoredPendingSearchStep[]>()
      .notNull(),
    stepsPendingSince: timestamptz('steps_pending_since'),
    checkAfter: timestamptz('check_after').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('station_search_schedule_set_idx').on(table.setId),
    index('station_search_schedule_team_idx').on(table.teamId),
    index('station_search_schedule_line_idx').on(table.lineId),
    index('station_search_schedule_check_after_idx').on(table.checkAfter),
    index('station_search_schedule_steps_pending_idx')
      .on(table.stepsPendingSince)
      .where(sql`${table.stepsPendingSince} is not null`),
  ],
);

export interface StoredSearchAdmission {
  readonly searchId: string;
  readonly amount: number;
  readonly currency: string;
  // Missing on an admission stored before canary proposals spent apart.
  readonly pool?: 'search' | 'canary';
  readonly admittedAt: string;
}

export interface StoredPendingSearchStep {
  readonly kind: 'start' | 'join';
  readonly searchId: string;
  readonly at: string;
  readonly request: string | null;
  readonly candidates: string[];
  readonly searched: string[];
  readonly addedTasks: string[];
  readonly replaced: {
    readonly lastStartedAt: string | null;
    readonly lastSkipReason: SearchSkipReason | null;
    readonly lastSkipAt: string | null;
    readonly alertPendingSince: string | null;
    readonly checkAfter: string;
    readonly startedCheckAfter: string;
  } | null;
}

export const lineSearchBudget = pgTable(
  'line_search_budget',
  {
    lineId: text('line_id').notNull(),
    month: timestamptz('month').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    admissions: jsonb('admissions').$type<StoredSearchAdmission[]>().notNull(),
    warned: boolean('warned').notNull().default(false),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.lineId, table.month] }),
    index('line_search_budget_team_idx').on(table.teamId),
  ],
);

export const searchJudgeSpend = pgTable(
  'search_judge_spend',
  {
    workspaceId: text('workspace_id').notNull(),
    purpose: text('purpose').notNull(),
    key: text('key').notNull(),
    searchId: text('search_id')
      .notNull()
      .references(() => replaySearch.id, { onDelete: 'cascade' }),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    spentAt: timestamptz('spent_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.purpose, table.key] }),
    index('search_judge_spend_search_idx').on(table.searchId),
    check('search_judge_spend_currency_code', isCurrencyCode(table.currency)),
  ],
);

// What judging the runs of a station's calibration outside a search cost, for the line's month (DOP-77).
export const replayJudgeSpend = pgTable(
  'replay_judge_spend',
  {
    workspaceId: text('workspace_id').notNull(),
    purpose: text('purpose').notNull(),
    key: text('key').notNull(),
    replayId: text('replay_id')
      .notNull()
      .references(() => replay.id, { onDelete: 'cascade' }),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    spentAt: timestamptz('spent_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.purpose, table.key] }),
    index('replay_judge_spend_line_idx').on(table.lineId, table.spentAt),
    index('replay_judge_spend_replay_idx').on(table.replayId),
    check('replay_judge_spend_currency_code', isCurrencyCode(table.currency)),
  ],
);

export const replayJudgingFailure = pgEnum(
  'replay_judging_failure',
  JUDGING_FAILURE_CODES,
);

export const pairOrder = pgEnum('pair_order', PAIR_ORDERS);

export const changeJudging = pgTable(
  'change_judging',
  {
    runId: text('run_id').notNull(),
    attempt: integer('attempt').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    claims: jsonb('claims').$type<string[]>().notNull(),
    passThreshold: doublePrecision('pass_threshold').notNull(),
    mustHold: jsonb('must_hold').$type<string[]>().notNull().default([]),
    referenceRunId: text('reference_run_id').notNull(),
    referenceStacks: text('reference_stacks').array().notNull(),
    // The team judge whose sessions alone judge it; null until its first session when no reading names one.
    judgedBy: text('judged_by'),
    queuedAt: timestamptz('queued_at').notNull(),
    pending: boolean('pending').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    judgedAt: timestamptz('judged_at'),
    failure: replayJudgingFailure('failure'),
    failedAt: timestamptz('failed_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'change_judging_job_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
    primaryKey({ columns: [table.runId, table.attempt] }),
    index('change_judging_pending_idx')
      .on(table.queuedAt)
      .where(sql`${table.pending}`),
    index('change_judging_team_idx').on(table.teamId),
  ],
);

// The judge's verdict, for one calibration replay, on the work a first run people sent back submitted (R11-P3-18).
// An aggregate of its own: a replay's deletion deletes its judgments through the aggregate, never by a cascade.
export const ownWorkJudgment = pgTable(
  'own_work_judgment',
  {
    replayId: text('replay_id').notNull(),
    originalRunId: text('original_run_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    taskId: text('task_id').notNull(),
    referenceRunId: text('reference_run_id'),
    referenceStacks: text('reference_stacks').array().notNull(),
    // The station's check on the work when the judge was asked; null on judgments asked before it was read.
    checks: jsonb('checks').$type<StoredEntryChecks>(),
    judging: jsonb('judging').$type<StoredEntryJudging>().notNull(),
    pending: boolean('pending').notNull(),
    requestedAt: timestamptz('requested_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.replayId, table.originalRunId] }),
    index('own_work_judgment_original_idx').on(table.originalRunId),
    check(
      'own_work_judgment_pending_has_reference',
      sql`not ${table.pending} or ${table.referenceRunId} is not null`,
    ),
  ],
);

export const sideBySideJudging = pgTable(
  'side_by_side_judging',
  {
    runId: text('run_id').notNull(),
    otherRunId: text('other_run_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    claims: jsonb('claims').$type<string[]>().notNull(),
    passThreshold: doublePrecision('pass_threshold').notNull(),
    mustHold: jsonb('must_hold').$type<string[]>().notNull().default([]),
    referenceRunId: text('reference_run_id').notNull(),
    referenceStacks: text('reference_stacks').array().notNull(),
    shownOrder: pairOrder('shown_order').notNull(),
    // The team judge whose sessions alone judge it; null until its first session when no reading names one.
    judgedBy: text('judged_by'),
    queuedAt: timestamptz('queued_at').notNull(),
    pending: boolean('pending').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    judgedAt: timestamptz('judged_at'),
    failure: replayJudgingFailure('failure'),
    failedAt: timestamptz('failed_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'side_by_side_judging_job_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
    primaryKey({ columns: [table.runId, table.otherRunId] }),
    index('side_by_side_judging_pending_idx')
      .on(table.queuedAt)
      .where(sql`${table.pending}`),
    index('side_by_side_judging_team_idx').on(table.teamId),
  ],
);

export const replayRunDecided = pgEnum(
  'replay_run_decided',
  REPLAY_RUN_DECISIONS,
);

export const replayRunDecision = pgTable(
  'replay_run_decision',
  {
    runId: text('run_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    replayId: text('replay_id').notNull(),
    decided: replayRunDecided('decided').notNull(),
    unreplayableReason: unreplayableReason('unreplayable_reason'),
    trialFingerprint: text('trial_fingerprint'),
    movesOnAfter: jsonb('moves_on_after').$type<string[]>(),
    decidedAt: timestamptz('decided_at').defaultNow().notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('replay_run_decision_team_idx').on(table.teamId),
    index('replay_run_decision_replay_idx').on(table.replayId),
    check(
      'replay_run_decision_unreplayable_reason',
      sql`(${table.decided} = 'unreplayable') = (${table.unreplayableReason} is not null)`,
    ),
  ],
);

export const sentBackMeasure = pgEnum('sent_back_measure', SENT_BACK_MEASURES);

export const stationCalibration = pgTable(
  'station_calibration',
  {
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    setId: text('set_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    agentFingerprint: text('agent_fingerprint'),
    rubricVersion: text('rubric_version'),
    replayId: text('replay_id').notNull(),
    runs: integer('runs').notNull(),
    succeeded: integer('succeeded').notNull(),
    pairedTasks: integer('paired_tasks').notNull(),
    discordantTasks: integer('discordant_tasks').notNull(),
    // Null on readings stored before DOP-78, which paired each task once.
    distinctPairedTasks: integer('distinct_paired_tasks'),
    uncorrectedTasks: integer('uncorrected_tasks').notNull(),
    sentBackRuns: integer('sent_back_runs').notNull(),
    sentBackSucceeded: integer('sent_back_succeeded').notNull(),
    sentBackTasks: integer('sent_back_tasks').notNull(),
    // Readings stored before R11-P3-18 read replays of the work people sent back.
    sentBackMeasure: sentBackMeasure('sent_back_measure')
      .notNull()
      .default('replays'),
    missedClaims: jsonb('missed_claims')
      .$type<
        readonly {
          readonly claim: string;
          readonly failed: number;
          readonly mustHold?: boolean;
        }[]
      >()
      .notNull(),
    referenceMisses: integer('reference_misses').notNull().default(0),
    // Readings kept before R11-P3-14 counted none.
    unreachedRuns: integer('unreached_runs').notNull().default(0),
    // Readings kept before R11-P3-47 left none out.
    conflictOnlyRuns: integer('conflict_only_runs').notNull().default(0),
    // Readings kept before R11-P3-49 left none out.
    unattributedRuns: integer('unattributed_runs').notNull().default(0),
    passRule: jsonb('pass_rule').$type<StoredPassRule>(),
    measuredAt: timestamptz('measured_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    unique('station_calibration_config_idx')
      .on(table.stationId, table.fingerprint, table.rubricVersion)
      .nullsNotDistinct(),
    index('station_calibration_station_measured_idx').on(
      table.stationId,
      table.measuredAt,
    ),
    index('station_calibration_set_idx').on(table.setId),
  ],
);

export const judgeProposalStage = pgEnum(
  'judge_proposal_stage',
  JUDGE_PROPOSAL_STAGES,
);

export const judgeProposalOrigin = pgEnum(
  'judge_proposal_origin',
  JUDGE_PROPOSAL_ORIGINS,
);

export const judgeProposalDecline = pgEnum(
  'judge_proposal_decline',
  JUDGE_PROPOSAL_DECLINES,
);

export const judgeProposal = pgTable(
  'judge_proposal',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    stationKey: text('station_key').notNull(),
    setId: text('set_id').notNull(),
    replayId: text('replay_id').notNull(),
    seedCandidateId: text('seed_candidate_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    rubricVersion: text('rubric_version'),
    // Proposals made before drafts are proofs (R11-P2-93).
    origin: judgeProposalOrigin('origin').notNull().default('proof'),
    evidence: text('evidence').notNull(),
    claims: jsonb('claims').$type<string[]>().notNull(),
    passThreshold: doublePrecision('pass_threshold').notNull(),
    mustHold: jsonb('must_hold').$type<string[]>().notNull().default([]),
    added: jsonb('added').$type<StoredAddedClaim[]>().notNull(),
    removed: jsonb('removed').$type<StoredRemovedClaim[]>().notNull(),
    kept: jsonb('kept').$type<StoredKeptClaim[]>().notNull(),
    hardened: jsonb('hardened')
      .$type<StoredHardenedClaim[]>()
      .notNull()
      .default([]),
    tightened: jsonb('tightened')
      .$type<StoredTightenedClaim[]>()
      .notNull()
      .default([]),
    // Claims a person's draft limits to where the task asks for them, never proved on replays (R11-P2-97).
    loosened: jsonb('loosened')
      .$type<StoredLoosenedClaim[]>()
      .notNull()
      .default([]),
    marks: jsonb('marks').$type<StoredProposalMark[]>().notNull(),
    effects: jsonb('effects')
      .$type<StoredClaimEffect[]>()
      .notNull()
      .default([]),
    estimateAmount: amount('estimate_amount').notNull(),
    estimateCurrency: text('estimate_currency').notNull(),
    stage: judgeProposalStage('stage').notNull(),
    before: jsonb('before').$type<StoredCalibrationFigures>().notNull(),
    after: jsonb('after').$type<StoredCalibrationFigures>(),
    agreement: jsonb('agreement').$type<StoredSelfAgreement>(),
    declined: judgeProposalDecline('declined'),
    pullRequestId: text('pull_request_id'),
    createdAt: timestamptz('created_at').notNull(),
    concludedAt: timestamptz('concluded_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'judge_proposal_estimate_currency_code',
      isCurrencyCode(table.estimateCurrency),
    ),
    uniqueIndex('judge_proposal_evidence_idx').on(
      table.stationId,
      table.evidence,
    ),
    // One proposal a station proves at a time.
    uniqueIndex('judge_proposal_proving_idx')
      .on(table.stationId)
      .where(sql`${table.stage} = 'proving'`),
    index('judge_proposal_line_idx').on(table.lineId, table.createdAt),
    index('judge_proposal_team_idx').on(table.teamId),
  ],
);

export const judgeProposalSpend = pgTable(
  'judge_proposal_spend',
  {
    workspaceId: text('workspace_id').notNull(),
    purpose: text('purpose').notNull(),
    key: text('key').notNull(),
    proposalId: text('proposal_id')
      .notNull()
      .references(() => judgeProposal.id, { onDelete: 'cascade' }),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    spentAt: timestamptz('spent_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.purpose, table.key] }),
    index('judge_proposal_spend_proposal_idx').on(table.proposalId),
    check('judge_proposal_spend_currency_code', isCurrencyCode(table.currency)),
  ],
);

export const judgeBudgetWaitKind = pgEnum(
  'judge_budget_wait_kind',
  JUDGE_BUDGET_WAITS,
);

// The judging a station waits to do on the line's monthly search ceiling, one row a station, so a raised ceiling wakes it and the station says what would let it go ahead.
// The latest refusal of each team's judge by runs, by the judge's stamp: a judge stamped otherwise is not refused.
export const judgeRefusal = pgTable('judge_refusal', {
  teamId: text('team_id').primaryKey(),
  stamp: text('stamp').notNull(),
  refusedAt: timestamptz('refused_at').notNull(),
});

export const judgeBudgetWait = pgTable(
  'judge_budget_wait',
  {
    stationId: text('station_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    kind: judgeBudgetWaitKind('kind').notNull(),
    estimateAmount: amount('estimate_amount').notNull(),
    committedAmount: amount('committed_amount').notNull(),
    ceilingAmount: amount('ceiling_amount').notNull(),
    currency: text('currency').notNull(),
    sized: boolean('sized').notNull(),
    recordedAt: timestamptz('recorded_at').notNull(),
  },
  (table) => [
    index('judge_budget_wait_line_idx').on(table.lineId),
    index('judge_budget_wait_team_idx').on(table.teamId),
    check('judge_budget_wait_currency_code', isCurrencyCode(table.currency)),
  ],
);
