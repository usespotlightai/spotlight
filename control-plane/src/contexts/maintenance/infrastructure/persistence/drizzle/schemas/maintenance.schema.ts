import {
  type EarlyReadKind,
  RUN_DIGEST_STATES,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { PATTERN_STATES } from '@maintenance/domain/lifecycles/pattern.lifecycle';
import type {
  CHANGE_VERDICT_KINDS,
  ChangeVerdictConfidence,
} from '@maintenance/domain/services/config-change-verdict';
import type { FIX_PROOF_KINDS } from '@maintenance/domain/services/fix-proof';
import { OUTSIDE_CAUSES } from '@maintenance/domain/services/outside-cause';
import { CORRECTION_SOURCES } from '@maintenance/domain/value-objects/correction-source';
import { WITHOUT_RUN_REASONS } from '@maintenance/domain/value-objects/correction-without-run';
import { CHECK_OUTCOMES } from '@maintenance/domain/value-objects/history-check';
import {
  LESSON_COMPONENTS,
  LESSON_CONFIDENCES,
  LESSON_KINDS,
  LESSON_SCOPES,
  LESSON_VERDICTS,
  type LessonSource,
} from '@maintenance/domain/value-objects/lesson-evidence';
import { PATTERN_CONCERNS } from '@maintenance/domain/value-objects/pattern-concern';
import { PATTERN_FILING_KINDS } from '@maintenance/domain/value-objects/pattern-route';
import { PATTERN_SOURCES } from '@maintenance/domain/value-objects/pattern-source';
import { PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import { USAGE_DETECTORS } from '@maintenance/domain/value-objects/usage-detector';
import { USAGE_WAITING_FOR } from '@maintenance/domain/value-objects/usage-settling';
import {
  amount,
  jsonb,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const correctionSource = pgEnum('correction_source', CORRECTION_SOURCES);
export const patternType = pgEnum('pattern_type', PATTERN_TYPES);
export const patternState = pgEnum('pattern_state', PATTERN_STATES);
export const patternSource = pgEnum('pattern_source', PATTERN_SOURCES);
export const usageDetector = pgEnum('usage_detector', USAGE_DETECTORS);
export const usageWaitingFor = pgEnum('usage_waiting_for', USAGE_WAITING_FOR);
export const patternRouteKind = pgEnum('pattern_route', PATTERN_FILING_KINDS);
export const classificationVerdict = pgEnum('correction_verdict', [
  'none',
  'pattern',
]);

export interface CheckedCorrectionColumn {
  readonly correctionId: string;
  readonly outcome: (typeof CHECK_OUTCOMES)[number];
  readonly paths: readonly string[];
  readonly pathsOmitted: number;
}

export interface PatternNamingColumn {
  readonly key: string;
  readonly summary: string;
  readonly type: string;
  readonly concerns?: string;
}

// A part of the station config that a config fix changed: a skill by its key, the prompt, or the settings of the Terraform.
export type ConfigFixPartColumn =
  | { readonly kind: 'skill'; readonly key: string }
  | { readonly kind: 'prompt' | 'settings' };

// Spotlight's before/after verdict on the merged config change of a pattern's search.
export interface ChangeVerdictColumn {
  readonly kind: (typeof CHANGE_VERDICT_KINDS)[number];
  readonly confidence: ChangeVerdictConfidence;
  readonly before: { readonly count: number; readonly runs: number } | null;
  readonly after: { readonly count: number; readonly runs: number } | null;
  readonly pValue: number | null;
  readonly at: string;
  readonly counts?: 'station-corrections' | 'station-outcome';
  readonly afterDays?: number;
  readonly measured?: {
    readonly worseOn: readonly string[];
    readonly runsBefore: number;
    readonly runsAfter: number;
  };
  readonly take?: 'not-seen' | 'not-known';
  readonly sinceTake?: true;
}

export interface CanaryVerdictColumn {
  readonly pullRequest: string;
  readonly kind: 'helped' | 'hurt' | 'inconclusive';
  readonly confidence: 'high' | 'medium';
  readonly at: string;
  // Absent on verdicts recorded before DOP-16, which all came from a canary.
  readonly from?: 'canary' | 'unused-removal';
}

export interface SearchBlockColumn {
  readonly since: string;
  readonly reason: string;
}

export interface PatternMergeColumn {
  readonly summary: string;
  readonly reason: string;
  readonly at: string;
}

export interface FixProofColumn {
  readonly pullRequest: string;
  readonly head: string;
  readonly kind: (typeof FIX_PROOF_KINDS)[number];
  readonly tally: {
    readonly caught: number;
    readonly missed: number;
    readonly tooWide: number;
    readonly notCheckable: number;
  } | null;
  readonly checkedCommit: string | null;
  readonly changesConfig: boolean;
  readonly at: string;
}

export interface CheckedCommitColumn {
  readonly repository: string;
  readonly commit: string;
}

export interface UsageFindingColumn {
  readonly subject: string | null;
  readonly proposal: string | null;
  readonly measure: {
    readonly value: number;
    readonly threshold: number;
    readonly unit: string;
    readonly currency: string | null;
  };
  readonly runs: number;
  readonly tasks: number;
  readonly from: string;
  readonly to: string;
  readonly agentFingerprint: string | null;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  readonly examples: readonly {
    readonly runId: string;
    readonly taskId: string;
    readonly beganAt: string;
    readonly note: string;
    readonly output: string | null;
    readonly steps?: readonly number[];
    readonly failedTests?: readonly string[];
  }[];
  readonly namedTasks: readonly {
    readonly taskId: string;
    readonly name: string;
  }[];
  readonly targets?: readonly string[];
  readonly configCause?:
    | { readonly kind: 'prompt'; readonly quote: string }
    | { readonly kind: 'hand-back'; readonly note: string };
  readonly prose?: ProseColumn;
}

type ProsePartColumn =
  | { readonly kind: 'text' | 'value'; readonly text: string }
  | {
      readonly kind: 'station';
      readonly stationId: string;
      readonly name: string;
    };

export interface ProseColumn {
  readonly headline: string;
  readonly paragraphs: readonly (readonly ProsePartColumn[])[];
  readonly share: {
    readonly part: string;
    readonly rest: string;
    readonly percent: number;
  } | null;
  readonly proposal: readonly ProsePartColumn[] | null;
  readonly examplesLead: string | null;
}

export const outsideCause = pgEnum('outside_cause', OUTSIDE_CAUSES);

export const correction = pgTable(
  'correction',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    taskId: text('task_id').notNull(),
    runId: text('run_id').notNull(),
    source: correctionSource('source').notNull(),
    key: text('key').notNull(),
    text: text('text'),
    // The pull request of the task that a revert undid; null for a revert recorded before Spotlight kept it.
    revertedPullRequest: text('reverted_pull_request'),
    repository: text('repository'),
    path: text('path'),
    lineStart: integer('line_start'),
    lineEnd: integer('line_end'),
    pairRepository: text('pair_repository'),
    before: text('before'),
    after: text('after'),
    // The agent's commit a review comment was on, until the agent's next push pairs it into before and after.
    reviewedHead: text('reviewed_head'),
    notePosition: integer('note_position'),
    authorId: text('author_id'),
    at: timestamptz('at').notNull(),
    // Why it is no mistake of its run, as when the base moved after the run pushed.
    outsideCause: outsideCause('outside_cause'),
    // Who retracted it as no fault of the agent's, and when, kept after an undo; null by when a person dismissed its review on GitHub.
    retractedBy: text('retracted_by'),
    retractedAt: timestamptz('retracted_at'),
    // Who undid the last retraction, and when.
    restoredBy: text('restored_by'),
    restoredAt: timestamptz('restored_at'),
    verdict: classificationVerdict('verdict'),
    patterns: jsonb('patterns').$type<PatternNamingColumn[]>(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('correction_task_key_idx').on(table.taskId, table.key),
    index('correction_station_at_idx').on(table.stationId, table.at),
    index('correction_team_idx').on(table.teamId),
    index('correction_line_idx').on(table.lineId),
    index('correction_workspace_idx').on(table.workspaceId),
    check(
      'correction_pair_whole',
      sql`(${table.before} is null) = (${table.after} is null) and (${table.before} is null) = (${table.pairRepository} is null)`,
    ),
    check(
      'correction_reviewed_head_unpaired',
      sql`${table.reviewedHead} is null or (${table.source} = 'review-comment' and ${table.before} is null)`,
    ),
    check(
      'correction_pattern_classified',
      sql`(${table.verdict} = 'pattern') = (${table.patterns} is not null)`,
    ),
  ],
);

// A correction recorded before review feedback went to the run that wrote the code, until Spotlight attributes it so.
export const unattributedCorrection = pgTable('unattributed_correction', {
  correctionId: text('correction_id')
    .primaryKey()
    .references(() => correction.id, { onDelete: 'cascade' }),
});

// A correction whose outside cause Spotlight has not read by commit order yet, with the cause found while a pattern holds it, and when to read again one GitHub could not say for. How many times GitHub could not say, and when Spotlight stopped asking: its cause is then unknown, and shown so.
export const causeUnreadCorrection = pgTable('cause_unread_correction', {
  correctionId: text('correction_id')
    .primaryKey()
    .references(() => correction.id, { onDelete: 'cascade' }),
  found: outsideCause('found'),
  dueAt: timestamptz('due_at'),
  unknownReads: integer('unknown_reads').notNull().default(0),
  unknownSince: timestamptz('unknown_since'),
});

// An agent's review recorded or classified before grouping told the reviewer's own words from what Spotlight found under its note, or from how it asked the agent to check the work again, until Spotlight reads it again in the reviewer's own words (R11-P3-59). When to try again one a pattern holds.
export const reviewToReread = pgTable('review_to_reread', {
  correctionId: text('correction_id')
    .primaryKey()
    .references(() => correction.id, { onDelete: 'cascade' }),
  dueAt: timestamptz('due_at'),
});

// How far the backfill of reviews missed before R11-P3-3 got: one row, every review submitted before its time recorded or found kept (R11-P1-69).
export const reviewsBackfilled = pgTable('reviews_backfilled', {
  key: text('key').primaryKey(),
  through: timestamptz('through').notNull(),
});

export const correctionWithoutRunReason = pgEnum(
  'correction_without_run_reason',
  WITHOUT_RUN_REASONS,
);

// A correction no run of its task could take, kept with why so the line still counts it.
export const correctionWithoutRun = pgTable(
  'correction_without_run',
  {
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    taskId: text('task_id').notNull(),
    source: correctionSource('source').notNull(),
    key: text('key').notNull(),
    reviewedHead: text('reviewed_head'),
    reason: correctionWithoutRunReason('reason').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.key] }),
    index('correction_without_run_line_at_idx').on(table.lineId, table.at),
    index('correction_without_run_team_idx').on(table.teamId),
    index('correction_without_run_workspace_idx').on(table.workspaceId),
  ],
);

export const patternConcern = pgEnum('pattern_concern', PATTERN_CONCERNS);

export interface StoredSearchHandOver {
  readonly searchId: string;
  readonly candidate: string;
  readonly evidence: string;
  readonly changes: readonly {
    readonly part: string;
    readonly name: string | null;
    readonly kind: 'added' | 'removed' | 'changed';
    readonly was: string | null;
    readonly now: string | null;
  }[];
}

export const pattern = pgTable(
  'pattern',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    key: text('key').notNull(),
    summary: text('summary').notNull(),
    type: patternType('type').notNull(),
    // What the mistake of a pattern from corrections is in: the change, or the pull request's own text. Null for a change.
    concerns: patternConcern('concerns'),
    source: patternSource('source').notNull(),
    detector: usageDetector('detector'),
    stationId: text('station_id'),
    finding: jsonb('finding').$type<UsageFindingColumn>(),
    settlingRuns: integer('settling_runs'),
    settlingTasks: integer('settling_tasks'),
    settlingWaitingFor: usageWaitingFor('settling_waiting_for'),
    state: patternState('state').notNull(),
    routeKind: patternRouteKind('route_kind'),
    // Without a route kind, the task that a dismissed pattern was filed to, or whose fix one that waits for the team came back after.
    routeTaskId: text('route_task_id'),
    routeMemoryId: text('route_memory_id'),
    routeRevisionId: text('route_revision_id'),
    routeRetirementId: text('route_retirement_id'),
    surfacedAt: timestamptz('surfaced_at'),
    fixingSince: timestamptz('fixing_since'),
    searchClaimedAt: timestamptz('search_claimed_at'),
    // When and why the last station search of the pattern ended without a config change, while the pattern waits for the team.
    searchEndedAt: timestamptz('search_ended_at'),
    searchEndReason: text('search_end_reason'),
    searchEndRetries: boolean('search_end_retries').notNull().default(false),
    searchEndForCanary: boolean('search_end_for_canary')
      .notNull()
      .default(false),
    // What the search compared on (the pattern's signal code, or 'success'), and the tasks of a usage pattern it saw; null where Spotlight did not keep them.
    searchEndComparedOn: text('search_end_compared_on'),
    searchEndSeenTasks: integer('search_end_seen_tasks'),
    // The best candidate the search left to a person, for the team to open; null when it left none.
    searchEndHandOver: jsonb(
      'search_end_hand_over',
    ).$type<StoredSearchHandOver>(),
    // When and why the station refused the search Spotlight asked for by itself, while the pattern waits for the team, and when the station said it may take it again.
    searchRefusedAt: timestamptz('search_refused_at'),
    searchRefusalReason: text('search_refusal_reason'),
    searchRefusalRetryAt: timestamptz('search_refusal_retry_at'),
    searchFailedAt: timestamptz('search_failed_at'),
    // A merged fix that changed files of the line's station config: when it merged, the files it changed (by their path in the folder of the line's Terraform; null for a fix merged before they were kept), when Spotlight found that the runs of the station still used the config from before it, and which parts of the config they still used.
    configFixMergedAt: timestamptz('config_fix_merged_at'),
    configFixFiles: text('config_fix_files').array(),
    configFixUnappliedAt: timestamptz('config_fix_unapplied_at'),
    // When a person reverted the merged fix of the pattern's task, by which pull request and why, while the pattern waits for the team.
    fixRevertedAt: timestamptz('fix_reverted_at'),
    fixRevertedBy: text('fix_reverted_by'),
    fixRevertReason: text('fix_revert_reason'),
    // The merged pull request of the fix that the person reverted, when Spotlight knows it.
    fixRevertedPullRequest: text('fix_reverted_pull_request'),
    // When the agent of the pattern's task handed it back with no change, its task and why, while the pattern waits for the team.
    handedBackAt: timestamptz('handed_back_at'),
    handedBackBy: text('handed_back_by'),
    handBackReason: text('hand_back_reason'),
    configFixUnappliedParts: jsonb('config_fix_unapplied_parts').$type<
      ConfigFixPartColumn[]
    >(),
    // The config pull request of the pattern's search that merged, when, and Spotlight's before/after verdict on it, until the pattern is filed again.
    searchFixPullRequest: text('search_fix_pull_request'),
    searchFixMergedAt: timestamptz('search_fix_merged_at'),
    // The config fingerprint the merged change proposed: only runs on it show the fix.
    searchFixFingerprint: text('search_fix_fingerprint'),
    searchFixBasedOn: text('search_fix_based_on'),
    // On Spotlight's clock, when it saw the station take the change.
    searchFixTakenAt: timestamptz('search_fix_taken_at'),
    // Of a change that merged before search_fix_taken_at was kept: when the station took it, or when Spotlight heard of the merge.
    searchFixLiveSince: timestamptz('search_fix_live_since'),
    searchFixVerdict: jsonb('search_fix_verdict').$type<ChangeVerdictColumn>(),
    searchFixBefore: jsonb('search_fix_before').$type<{
      readonly count: number;
      readonly runs: number;
    }>(),
    // An outside change its search waits on, that resolved it, or that it waited on: the live run config, the run config its evidence ran on, on Spotlight's clock when the station took it and until when its search waits, and the pull request and search that made it, when known.
    outsideChangeFingerprint: text('outside_change_fingerprint'),
    outsideChangeBasedOn: text('outside_change_based_on'),
    outsideChangeLiveSince: timestamptz('outside_change_live_since'),
    outsideChangeUntil: timestamptz('outside_change_until'),
    outsideChangePullRequest: text('outside_change_pull_request'),
    outsideChangeSearchId: text('outside_change_search_id'),
    canaryVerdict: jsonb('canary_verdict').$type<CanaryVerdictColumn>(),
    // Why the config pull request of its search waits for the station's file in the repository, while the pattern waits for that change.
    searchBlock: jsonb('search_block').$type<SearchBlockColumn>(),
    // The config pull request its search opened, while the pattern waits for the team to merge it.
    searchPullRequest: text('search_pull_request'),
    dismissedBy: text('dismissed_by'),
    dismissedAt: timestamptz('dismissed_at'),
    dismissedUntil: timestamptz('dismissed_until'),
    dismissedReason: text('dismissed_reason'),
    checkCommand: text('check_command'),
    checkedAt: timestamptz('checked_at'),
    checkResults: jsonb('check_results').$type<CheckedCorrectionColumn[]>(),
    // The commits the History check ran on, one per repository whose clone had nothing uncommitted.
    checkCommits: jsonb('check_commits').$type<CheckedCommitColumn[]>(),
    // Spotlight's verdict on the head of each open pull request of the fix, while it is filed or fixing.
    fixProofs: jsonb('fix_proofs')
      .$type<FixProofColumn[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // The pattern of the line it is filed with because their evidence overlaps, why, and since when.
    linkedTo: text('linked_to'),
    linkReason: text('link_reason'),
    linkedAt: timestamptz('linked_at'),
    // The pattern of its link whose station search it went to, when it did not ask for that search itself; kept after the search ended.
    searchedWith: text('searched_with'),
    // The station whose search or outside change it follows, kept after either ended.
    searchedStation: text('searched_station'),
    // The patterns a person unlinked it from, which Spotlight never links it to again.
    separatedFrom: text('separated_from')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // The patterns of corrections folded into it as the same mistake, and why, the latest last.
    merges: jsonb('merges')
      .$type<PatternMergeColumn[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    filedCount: integer('filed_count').notNull().default(0),
    mergedCount: integer('merged_count').notNull().default(0),
    closedCount: integer('closed_count').notNull().default(0),
    dismissedCount: integer('dismissed_count').notNull().default(0),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('pattern_line_source_key_idx').on(
      table.lineId,
      table.source,
      table.key,
    ),
    index('pattern_route_task_idx').on(table.routeTaskId),
    index('pattern_team_idx').on(table.teamId),
    index('pattern_workspace_idx').on(table.workspaceId),
    check(
      'pattern_link_whole',
      sql`(${table.linkedTo} is null) = (${table.linkReason} is null) and (${table.linkedTo} is null) = (${table.linkedAt} is null) and (${table.linkedTo} is null or ${table.linkedTo} <> ${table.id})`,
    ),
    check(
      'pattern_dismissal_whole',
      sql`(${table.state} = 'dismissed') = (${table.dismissedUntil} is not null)`,
    ),
    check(
      'pattern_search_claim_while_surfaced',
      sql`${table.searchClaimedAt} is null or ${table.state} = 'surfaced'`,
    ),
    check(
      'pattern_search_end_while_surfaced',
      sql`(${table.searchEndedAt} is null) = (${table.searchEndReason} is null) and (${table.searchEndedAt} is null or ${table.state} = 'surfaced') and (not ${table.searchEndForCanary} or ${table.searchEndedAt} is not null) and (not ${table.searchEndRetries} or (${table.searchEndedAt} is not null and not ${table.searchEndForCanary}))`,
    ),
    check(
      'pattern_search_refusal_while_surfaced',
      sql`(${table.searchRefusedAt} is null) = (${table.searchRefusalReason} is null) and (${table.searchRefusedAt} is null) = (${table.searchRefusalRetryAt} is null) and (${table.searchRefusedAt} is null or ${table.state} = 'surfaced')`,
    ),
    check(
      'pattern_search_failed_while_surfaced',
      sql`${table.searchFailedAt} is null or ${table.state} = 'surfaced'`,
    ),
    check(
      'pattern_config_fix_while_fixing',
      sql`(${table.configFixFiles} is null or ${table.configFixMergedAt} is not null) and (${table.configFixUnappliedParts} is null or (${table.configFixUnappliedAt} is not null and ${table.configFixFiles} is not null)) and (${table.configFixUnappliedAt} is null or ${table.configFixMergedAt} is not null) and (${table.configFixMergedAt} is null or (${table.configFixUnappliedAt} is null and ${table.state} = 'fixing' and ${table.routeKind}::text in ('task', 'search')) or (${table.configFixUnappliedAt} is not null and ${table.state} = 'surfaced'))`,
    ),
    check(
      'pattern_fix_revert_while_surfaced',
      sql`(${table.fixRevertedBy} is null or ${table.fixRevertedAt} is not null) and (${table.fixRevertedAt} is null or ${table.fixRevertedBy} is not null or ${table.fixRevertedPullRequest} is not null) and (${table.fixRevertedAt} is not null or (${table.fixRevertReason} is null and ${table.fixRevertedPullRequest} is null)) and (${table.fixRevertedAt} is null or ${table.state} = 'surfaced')`,
    ),
    check(
      'pattern_hand_back_while_surfaced',
      sql`(${table.handedBackAt} is null) = (${table.handedBackBy} is null) and (${table.handedBackAt} is null) = (${table.handBackReason} is null) and (${table.handedBackAt} is null or ${table.state} = 'surfaced')`,
    ),
    check(
      'pattern_search_fix_whole',
      sql`(${table.searchFixPullRequest} is null) = (${table.searchFixMergedAt} is null) and (${table.searchFixVerdict} is null or ${table.searchFixPullRequest} is not null)`,
    ),
    check(
      'pattern_outside_change_whole',
      sql`(${table.outsideChangeFingerprint} is null) = (${table.outsideChangeBasedOn} is null) and (${table.outsideChangeFingerprint} is null) = (${table.outsideChangeLiveSince} is null) and (${table.outsideChangeFingerprint} is null) = (${table.outsideChangeUntil} is null) and (${table.outsideChangeFingerprint} is not null or (${table.outsideChangePullRequest} is null and ${table.outsideChangeSearchId} is null))`,
    ),
    check(
      'pattern_usage_whole',
      sql`(${table.source} = 'usage') = (${table.detector} is not null) and (${table.source} = 'usage') = (${table.stationId} is not null) and (${table.source} = 'usage') = (${table.finding} is not null)`,
    ),
    check(
      'pattern_settling_while_fixing',
      sql`(${table.settlingRuns} is null) = (${table.settlingWaitingFor} is null) and (${table.settlingRuns} is not null) = (${table.source} = 'usage' and ${table.state} = 'fixing' and ${table.detector}::text <> 'ineffective-memory') and (${table.settlingRuns} is null or ${table.settlingRuns} >= 0)`,
    ),
    check(
      'pattern_settling_tasks_of_runs',
      sql`${table.settlingTasks} is null or (${table.settlingRuns} is not null and ${table.settlingTasks} >= 0 and ${table.settlingTasks} <= ${table.settlingRuns})`,
    ),
    check(
      'pattern_history_check_of_corrections',
      sql`${table.source} = 'corrections' or ${table.checkCommand} is null`,
    ),
  ],
);

export const patternMember = pgTable(
  'pattern_member',
  {
    patternId: text('pattern_id')
      .notNull()
      .references(() => pattern.id, { onDelete: 'cascade' }),
    correctionId: text('correction_id').notNull(),
    taskId: text('task_id').notNull(),
    stationId: text('station_id').notNull(),
    at: timestamptz('at').notNull(),
    // Whether an agent, such as the line's own review station, made the correction rather than a person.
    byAgent: boolean('by_agent').notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.patternId, table.correctionId] }),
    index('pattern_member_correction_idx').on(table.correctionId),
    index('pattern_member_task_idx').on(table.taskId),
  ],
);

export const taskGrouping = pgTable(
  'task_grouping',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    round: integer('round').notNull(),
    // False from when a grouping begins because its task finished until the task is decided. The rows from before this column stay true, also those that a refused tool call began.
    decided: boolean('decided').notNull().default(true),
    pending: boolean('pending').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('task_grouping_due_idx').on(table.pending, table.jobDueAt),
    index('task_grouping_team_idx').on(table.teamId),
    index('task_grouping_line_idx').on(table.lineId),
    check(
      'task_grouping_counts_not_negative',
      sql`${table.round} >= 1 and ${table.jobAttempts} >= 0`,
    ),
    // A task that only finished has one paid session. A server from before that rule cannot start another round for it either.
    check(
      'task_grouping_one_round_until_decided',
      sql`${table.decided} or ${table.round} = 1`,
    ),
  ],
);

export const groupingSpend = pgTable(
  'grouping_spend',
  {
    teamId: text('team_id').notNull(),
    month: text('month').notNull(),
    workspaceId: text('workspace_id').notNull(),
    spentUsd: amount('spent_usd').notNull(),
    sessions: integer('sessions').notNull().default(0),
    unpriced: integer('unpriced').notNull().default(0),
    estimated: integer('estimated').notNull().default(0),
    reserved: text('reserved')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.month] }),
    index('grouping_spend_workspace_idx').on(table.workspaceId),
  ],
);

export const repositoryRefusals = pgTable(
  'repository_refusals',
  {
    teamId: text('team_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    repositories: text('repositories')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    changedAt: timestamptz('changed_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [index('repository_refusals_workspace_idx').on(table.workspaceId)],
);

export interface ToolFailureColumn {
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
  readonly errorLine: string;
  readonly calls: number;
  readonly at: string;
  readonly output: string | null;
  readonly stepsAfter: number;
  readonly costAfter: {
    readonly amount: number;
    readonly currency: string;
  } | null;
}

export interface EarlyReadsColumn {
  readonly reads: readonly {
    readonly kind: EarlyReadKind;
    readonly tool: string;
    readonly target: string;
    readonly calls: number;
    readonly firstStep: number;
  }[];
  readonly droppedReads: number;
  readonly changed: boolean;
  readonly calls: number;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}

export interface WastedLookupsColumn {
  readonly pairs: readonly {
    readonly lookupKind: EarlyReadKind;
    readonly lookupTool: string;
    readonly lookupTarget: string;
    readonly lookupStep: number;
    readonly laterTool: string;
    readonly laterKey: string | null;
    readonly laterStep: number;
    readonly calls: number;
    readonly cost: {
      readonly amount: number;
      readonly currency: string;
    } | null;
    readonly example: string;
  }[];
  readonly droppedPairs: number;
}

export interface SetupTimeColumn {
  readonly setupMs: number;
  readonly wallMs: number;
  readonly steps: readonly {
    readonly name: string;
    readonly ms: number;
  }[];
}

export interface ToolLoopColumn {
  readonly tool: string;
  readonly command: string | null;
  readonly input: string | null;
  readonly inputKey: string;
  readonly occurrences: number;
  readonly longest: number;
  readonly calls: number;
  readonly at: string;
  readonly cost: {
    readonly amount: number;
    readonly currency: string;
  } | null;
}

export const runDigestState = pgEnum('run_digest_state', RUN_DIGEST_STATES);

export const runDigest = pgTable(
  'run_digest',
  {
    runId: text('run_id').notNull(),
    attempt: integer('attempt').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    taskId: text('task_id').notNull(),
    recordedAt: timestamptz('recorded_at').notNull(),
    state: runDigestState('state').notNull(),
    shape: integer('shape').notNull(),
    failures: jsonb('failures').$type<readonly ToolFailureColumn[]>().notNull(),
    droppedKinds: integer('dropped_kinds').notNull().default(0),
    setup: jsonb('setup').$type<SetupTimeColumn>(),
    loops: jsonb('loops')
      .$type<readonly ToolLoopColumn[]>()
      .notNull()
      .default([]),
    droppedLoopKinds: integer('dropped_loop_kinds').notNull().default(0),
    earlyReads: jsonb('early_reads').$type<EarlyReadsColumn>(),
    wastedLookups: jsonb('wasted_lookups').$type<WastedLookupsColumn>(),
    digestedAt: timestamptz('digested_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.attempt] }),
    index('run_digest_recorded_idx').on(table.recordedAt),
    index('run_digest_task_idx').on(table.taskId),
    index('run_digest_team_idx').on(table.teamId),
    index('run_digest_workspace_idx').on(table.workspaceId),
  ],
);

export const lessonScope = pgEnum('lesson_scope', LESSON_SCOPES);
export const lessonKind = pgEnum('lesson_kind', LESSON_KINDS);
export const lessonComponent = pgEnum('lesson_component', LESSON_COMPONENTS);
export const lessonVerdict = pgEnum('lesson_verdict', LESSON_VERDICTS);
export const lessonConfidence = pgEnum('lesson_confidence', LESSON_CONFIDENCES);

export interface LessonChangeColumn {
  readonly candidateId: string;
  readonly hypothesis: string;
  readonly diff: readonly {
    readonly part: string;
    readonly name: string | null;
    readonly kind: 'added' | 'removed' | 'changed';
    readonly was: string | null;
    readonly now: string | null;
  }[];
}

export interface LessonWideningColumn {
  readonly from: (typeof LESSON_SCOPES)[number];
  readonly to: (typeof LESSON_SCOPES)[number];
  readonly at: string;
  readonly confirmedBy: readonly string[];
  readonly note: string;
}

export interface LessonEvidenceColumn {
  readonly source: LessonSource;
  readonly ref: string;
  readonly at: string;
  readonly proposerVisible: boolean;
  readonly finding: (typeof LESSON_VERDICTS)[number] | null;
  readonly note: string;
  readonly confidence?: (typeof LESSON_CONFIDENCES)[number];
}

// What a pattern's station search taught. Verdict, confidence and the lesson's text are derived from its evidence and kept only to read it in SQL.
export const lesson = pgTable(
  'lesson',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id'),
    scope: lessonScope('scope').notNull(),
    kind: lessonKind('kind').notNull(),
    failureMode: text('failure_mode').notNull(),
    component: lessonComponent('component'),
    cue: text('cue').notNull(),
    lesson: text('lesson').notNull(),
    patternId: text('pattern_id'),
    candidateId: text('candidate_id'),
    change: jsonb('change').$type<LessonChangeColumn>(),
    evidence: jsonb('evidence').$type<LessonEvidenceColumn[]>().notNull(),
    verdict: lessonVerdict('verdict').notNull(),
    confidence: lessonConfidence('confidence').notNull(),
    supersededBy: text('superseded_by'),
    widenings: jsonb('widenings')
      .$type<LessonWideningColumn[]>()
      .notNull()
      .default([]),
    createdAt: timestamptz('created_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('lesson_team_idx').on(table.teamId),
    index('lesson_workspace_idx').on(table.workspaceId),
    // One lesson per change of a pattern's search, and one about the pattern itself.
    unique('lesson_pattern_change_key')
      .on(table.patternId, table.candidateId)
      .nullsNotDistinct(),
    check(
      'lesson_station_of_station_scope',
      sql`${table.scope} <> 'station' or ${table.stationId} is not null`,
    ),
    check(
      'lesson_change_of_candidate',
      sql`(${table.change} is null) = (${table.candidateId} is null)`,
    ),
  ],
);

// When usage pattern detection next looks at the runs of each line: the next sweep of every detector, and the first run digested since the digest detectors last looked.
export const usageDetectionSchedule = pgTable(
  'usage_detection_schedule',
  {
    lineId: text('line_id').primaryKey(),
    sweepDueAt: timestamptz('sweep_due_at').notNull(),
    digestedAt: timestamptz('digested_at'),
    // The earlier of the sweep and the look of the digest detectors.
    dueAt: timestamptz('due_at').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'usage_detection_schedule_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
    index('usage_detection_schedule_due_idx').on(table.dueAt),
  ],
);
