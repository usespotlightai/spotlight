import {
  ASSIST_SESSIONS,
  type AssistSessionsPort,
} from '@assist/application/ports/assist-sessions.port';
import {
  RUN_CHECK_FAILURES,
  type RunCheckFailuresPort,
} from '@change-review/application/ports/run-check-failures.port';
import {
  BRANCH_PUSHES,
  type BranchPushesPort,
} from '@github/application/ports/branch-pushes.port';
import {
  CHECK_RUNS,
  type CheckRunsPort,
} from '@github/application/ports/check-runs.port';
import {
  PAST_REVIEWS,
  type PastReviewsPort,
} from '@github/application/ports/past-reviews.port';
import {
  PULL_REQUEST_SUMMARIES,
  type PullRequestSummariesPort,
} from '@github/application/ports/pull-request-summaries.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  REVIEW_DISMISSALS as GITHUB_REVIEW_DISMISSALS,
  type ReviewDismissalsPort as GitHubReviewDismissalsPort,
} from '@github/application/ports/review-dismissals.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import {
  CONFIG_CHANGE_VERDICTS,
  type ConfigChangeVerdictsPort,
} from '@insights/application/ports/config-change-verdicts.port';
import {
  LINE_HAND_OFFS,
  type LineHandOffsPort,
} from '@insights/application/ports/line-hand-offs.port';
import { RUN_ENDING_CAUSES } from '@insights/application/ports/run-endings.port';
import {
  RUN_FACTS_REFRESH,
  type RunFactsRefreshPort,
} from '@insights/application/ports/run-facts-refresh.port';
import { SEND_BACK_CAUSES } from '@insights/application/ports/send-back-causes.port';
import {
  STATION_RUN_COUNTS,
  type StationRunCountsPort,
} from '@insights/application/ports/station-run-counts.port';
import {
  STATION_RUN_USAGE,
  type StationRunUsagePort,
} from '@insights/application/ports/station-run-usage.port';
import {
  STATION_WINDOW_RUNS,
  type StationWindowRunsPort,
} from '@insights/application/ports/station-window-runs.port';
import {
  APPLIED_COMMITS,
  type AppliedCommitsPort,
} from '@lines/application/ports/applied-commits.port';
import {
  LINES as LINES_VIEW,
  type LinesPort as LinesViewPort,
} from '@lines/application/ports/lines.port';
import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import { DismissPatternHandler } from '@maintenance/application/commands/handlers/dismiss-pattern.handler';
import { FilePatternHandler } from '@maintenance/application/commands/handlers/file-pattern.handler';
import { RebuildRunDigestsHandler } from '@maintenance/application/commands/handlers/rebuild-run-digests.handler';
import { RecordHistoryCheckHandler } from '@maintenance/application/commands/handlers/record-history-check.handler';
import { RetractCorrectionHandler } from '@maintenance/application/commands/handlers/retract-correction.handler';
import { SweepLineUsageHandler } from '@maintenance/application/commands/handlers/sweep-line-usage.handler';
import { UnlinkPatternHandler } from '@maintenance/application/commands/handlers/unlink-pattern.handler';
import { RebuildRunDigestsCommand } from '@maintenance/application/commands/rebuild-run-digests.command';
import { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import { UnlinkPatternCommand } from '@maintenance/application/commands/unlink-pattern.command';
import { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import {
  CHANGE_OUTCOMES,
  type ChangeOutcomesPort,
} from '@maintenance/application/ports/change-outcomes.port';
import {
  CONFIG_APPLIES,
  type ConfigAppliesPort,
} from '@maintenance/application/ports/config-applies.port';
import {
  CORRECTION_GROUPER,
  type CorrectionGrouperPort,
} from '@maintenance/application/ports/correction-grouper.port';
import {
  CORRECTIONS_WITHOUT_RUN,
  type CorrectionsWithoutRunPort,
} from '@maintenance/application/ports/corrections-without-run.port';
import {
  FIX_CHANGES,
  type FixChangesPort,
} from '@maintenance/application/ports/fix-changes.port';
import {
  FIX_CHECKS,
  type FixChecksPort,
} from '@maintenance/application/ports/fix-checks.port';
import {
  GROUPING_NOTICES,
  type GroupingNoticesPort,
} from '@maintenance/application/ports/grouping-notices.port';
import {
  HAND_OFFS,
  type HandOffsPort,
} from '@maintenance/application/ports/hand-offs.port';
import {
  HANDED_OVER_CHECKS,
  type HandedOverChecksPort,
} from '@maintenance/application/ports/handed-over-checks.port';
import {
  HELD_RUNS,
  type HeldRunsPort,
} from '@maintenance/application/ports/held-runs.port';
import {
  LINES,
  type LinesPort,
} from '@maintenance/application/ports/lines.port';
import {
  MISSED_REVIEWS,
  type MissedReviewsPort,
} from '@maintenance/application/ports/missed-reviews.port';
import {
  PATTERN_NOTICES,
  type PatternNoticesPort,
} from '@maintenance/application/ports/pattern-notices.port';
import {
  PEOPLE,
  type PeoplePort,
} from '@maintenance/application/ports/people.port';
import {
  PULL_REQUEST_MERGES,
  type PullRequestMergesPort,
} from '@maintenance/application/ports/pull-request-merges.port';
import {
  PUSHES_ON_BASE,
  type PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import {
  REVIEW_DISMISSALS,
  type ReviewDismissalsPort,
} from '@maintenance/application/ports/review-dismissals.port';
import {
  REVIEWS_BACKFILLED,
  type ReviewsBackfilledPort,
} from '@maintenance/application/ports/reviews-backfilled.port';
import {
  ROUTES,
  type RoutesPort,
} from '@maintenance/application/ports/routes.port';
import {
  RUN_CONFIGS,
  type RunConfigsPort,
} from '@maintenance/application/ports/run-configs.port';
import {
  RUN_COUNTS,
  type RunCountsPort,
} from '@maintenance/application/ports/run-counts.port';
import {
  RUN_MEASURES,
  type RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import {
  RUN_SUCCESS,
  type RunSuccessPort,
} from '@maintenance/application/ports/run-success.port';
import {
  RUN_TRAILS,
  type RunTrailsPort,
} from '@maintenance/application/ports/run-trails.port';
import {
  SEARCH_OUTCOMES as MAINTENANCE_SEARCH_OUTCOMES,
  type SearchOutcomesPort as MaintenanceSearchOutcomesPort,
} from '@maintenance/application/ports/search-outcomes.port';
import {
  STATION_ASKS,
  type StationAsksPort,
} from '@maintenance/application/ports/station-asks.port';
import {
  STATION_CALIBRATIONS,
  type StationCalibrationsPort,
} from '@maintenance/application/ports/station-calibrations.port';
import {
  STATION_ICONS,
  type StationIconsPort,
} from '@maintenance/application/ports/station-icons.port';
import {
  STATION_LIVE_CONFIGS,
  type StationLiveConfigsPort,
} from '@maintenance/application/ports/station-live-configs.port';
import {
  STATION_RUNS,
  type StationRunsPort,
} from '@maintenance/application/ports/station-runs.port';
import {
  STORED_LINES,
  type StoredLinesPort,
} from '@maintenance/application/ports/stored-lines.port';
import {
  USAGE_DIGESTS,
  type UsageDigestsPort,
} from '@maintenance/application/ports/usage-digests.port';
import {
  USAGE_MEMORIES,
  type UsageMemoriesPort,
} from '@maintenance/application/ports/usage-memories.port';
import {
  USAGE_RUNS,
  type UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import { WORK, type WorkPort } from '@maintenance/application/ports/work.port';
import { ListLessonsHandler } from '@maintenance/application/queries/handlers/list-lessons.handler';
import { ListLinePatternsHandler } from '@maintenance/application/queries/handlers/list-line-patterns.handler';
import { ListTaskCorrectionsHandler } from '@maintenance/application/queries/handlers/list-task-corrections.handler';
import { ReadCheckCorrectionsHandler } from '@maintenance/application/queries/handlers/read-check-corrections.handler';
import { ReadGroupingSpendHandler } from '@maintenance/application/queries/handlers/read-grouping-spend.handler';
import { ReadPatternTaskDraftHandler } from '@maintenance/application/queries/handlers/read-pattern-task-draft.handler';
import { ReadPatternHandler } from '@maintenance/application/queries/handlers/read-pattern.handler';
import { ReadTaskMaintenanceHandler } from '@maintenance/application/queries/handlers/read-task-maintenance.handler';
import { SearchTeamPatternsHandler } from '@maintenance/application/queries/handlers/search-team-patterns.handler';
import { ListLessonsQuery } from '@maintenance/application/queries/list-lessons.query';
import { ListLinePatternsQuery } from '@maintenance/application/queries/list-line-patterns.query';
import { ListTaskCorrectionsQuery } from '@maintenance/application/queries/list-task-corrections.query';
import { ReadCheckCorrectionsQuery } from '@maintenance/application/queries/read-check-corrections.query';
import { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import { ReadPatternTaskDraftQuery } from '@maintenance/application/queries/read-pattern-task-draft.query';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import { BriefLessons } from '@maintenance/application/services/brief-lessons.service';
import { CanaryPatternReadings } from '@maintenance/application/services/canary-pattern-readings.service';
import { CatchUpRunDigests } from '@maintenance/application/services/catch-up-run-digests.service';
import { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import { FixReplayAims } from '@maintenance/application/services/fix-replay-aims.service';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { PurgeRunDigests } from '@maintenance/application/services/purge-run-digests.service';
import { ReadOutsideCauses } from '@maintenance/application/services/read-outside-causes.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { RecordMissedReviews } from '@maintenance/application/services/record-missed-reviews.service';
import { ReviewsInOwnWords } from '@maintenance/application/services/reviews-in-own-words.service';
import { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { TeamCorrections } from '@maintenance/application/services/team-corrections.service';
import { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import {
  CORRECTIONS,
  type CorrectionRepository,
} from '@maintenance/domain/repositories/correction.repository';
import {
  GROUPING_SPENDS,
  type GroupingSpendRepository,
} from '@maintenance/domain/repositories/grouping-spend.repository';
import {
  LESSONS,
  type LessonRepository,
} from '@maintenance/domain/repositories/lesson.repository';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import {
  REPOSITORY_REFUSALS,
  type RepositoryRefusalsRepository,
} from '@maintenance/domain/repositories/repository-refusals.repository';
import {
  REVIEWS_TO_REREAD,
  type ReviewsToRereadRepository,
} from '@maintenance/domain/repositories/reviews-to-reread.repository';
import {
  RUN_DIGESTS,
  type RunDigestRepository,
} from '@maintenance/domain/repositories/run-digest.repository';
import {
  TASK_GROUPINGS,
  type TaskGroupingRepository,
} from '@maintenance/domain/repositories/task-grouping.repository';
import {
  USAGE_DETECTION_SCHEDULES,
  type UsageDetectionScheduleRepository,
} from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import { MaintenanceCanaryPatterns } from '@maintenance/infrastructure/acl/canary-patterns.adapter';
import { ChangeOutcomes } from '@maintenance/infrastructure/acl/change-outcomes.adapter';
import { ConfigApplies } from '@maintenance/infrastructure/acl/config-applies.adapter';
import { CorrectedRuns } from '@maintenance/infrastructure/acl/corrected-runs.adapter';
import { FixChanges } from '@maintenance/infrastructure/acl/fix-changes.adapter';
import { FixChecks } from '@maintenance/infrastructure/acl/fix-checks.adapter';
import { GroupingNotices } from '@maintenance/infrastructure/acl/grouping-notices.adapter';
import { HandOffs } from '@maintenance/infrastructure/acl/hand-offs.adapter';
import { HandedOverChecks } from '@maintenance/infrastructure/acl/handed-over-checks.adapter';
import { HeldRuns } from '@maintenance/infrastructure/acl/held-runs.adapter';
import { Lines } from '@maintenance/infrastructure/acl/lines.adapter';
import { MissedReviews } from '@maintenance/infrastructure/acl/missed-reviews.adapter';
import { PatternAims } from '@maintenance/infrastructure/acl/pattern-aims.adapter';
import { PatternNotices } from '@maintenance/infrastructure/acl/pattern-notices.adapter';
import { PatternSignalRuns } from '@maintenance/infrastructure/acl/pattern-signals.adapter';
import { People } from '@maintenance/infrastructure/acl/people.adapter';
import { PullRequestMerges } from '@maintenance/infrastructure/acl/pull-request-merges.adapter';
import { PushesOnBase } from '@maintenance/infrastructure/acl/pushes-on-base.adapter';
import { ReviewDismissals } from '@maintenance/infrastructure/acl/review-dismissals.adapter';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import { RunConfigs } from '@maintenance/infrastructure/acl/run-configs.adapter';
import { RunCounts } from '@maintenance/infrastructure/acl/run-counts.adapter';
import { RunEndings } from '@maintenance/infrastructure/acl/run-endings.adapter';
import { RunMeasures } from '@maintenance/infrastructure/acl/run-measures.adapter';
import { RunSuccess } from '@maintenance/infrastructure/acl/run-success.adapter';
import { RunTrails } from '@maintenance/infrastructure/acl/run-trails.adapter';
import { SearchAskTitles } from '@maintenance/infrastructure/acl/search-ask-titles.adapter';
import { SearchLessons } from '@maintenance/infrastructure/acl/search-lessons.adapter';
import { SearchOutcomes } from '@maintenance/infrastructure/acl/search-outcomes.adapter';
import { SendBackCauses } from '@maintenance/infrastructure/acl/send-back-causes.adapter';
import { StationAsks } from '@maintenance/infrastructure/acl/station-asks.adapter';
import { StationCalibrations } from '@maintenance/infrastructure/acl/station-calibrations.adapter';
import { StationIcons } from '@maintenance/infrastructure/acl/station-icons.adapter';
import { StationLiveConfigs } from '@maintenance/infrastructure/acl/station-live-configs.adapter';
import { StationRuns } from '@maintenance/infrastructure/acl/station-runs.adapter';
import { StationThemes } from '@maintenance/infrastructure/acl/station-themes.adapter';
import { StoredLines } from '@maintenance/infrastructure/acl/stored-lines.adapter';
import { UsageMemories } from '@maintenance/infrastructure/acl/usage-memories.adapter';
import { UsageRuns } from '@maintenance/infrastructure/acl/usage-runs.adapter';
import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import { MAINTENANCE_PAYLOAD_TYPES } from '@maintenance/infrastructure/events/maintenance-payload-types';
import { AssistCorrectionGrouper } from '@maintenance/infrastructure/grouping/assist-correction-grouper';
import { DrizzleCorrectionsWithoutRun } from '@maintenance/infrastructure/persistence/drizzle/ledgers/corrections-without-run.ledger';
import { DrizzleReviewsBackfilled } from '@maintenance/infrastructure/persistence/drizzle/ledgers/reviews-backfilled.ledger';
import { DrizzleUsageDigests } from '@maintenance/infrastructure/persistence/drizzle/readers/usage-digests.reader';
import {
  DrizzleCorrectionRepository,
  DrizzleReviewsToReread,
} from '@maintenance/infrastructure/persistence/drizzle/repositories/correction.repository';
import { DrizzleGroupingSpendRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/grouping-spend.repository';
import { DrizzleLessonRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/lesson.repository';
import { DrizzlePatternRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/pattern.repository';
import { DrizzleRepositoryRefusalsRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/repository-refusals.repository';
import { DrizzleRunDigestRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/run-digest.repository';
import { DrizzleTaskGroupingRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/task-grouping.repository';
import { DrizzleUsageDetectionScheduleRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/usage-detection-schedule.repository';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import { AdminRunDigestsController } from '@maintenance/presentation/http/controllers/admin-run-digests.controller';
import { AdminUsageDetectionController } from '@maintenance/presentation/http/controllers/admin-usage-detection.controller';
import { MaintenanceController } from '@maintenance/presentation/http/controllers/maintenance.controller';
import { RunnerMaintenanceController } from '@maintenance/presentation/http/controllers/runner-maintenance.controller';
import { RecordMissedReviewsWorker } from '@maintenance/presentation/workers/record-missed-reviews.worker';
import {
  PROPOSED_MEMORIES,
  type ProposedMemoriesPort,
} from '@memory/application/ports/proposed-memories.port';
import {
  RETIREMENT_PROPOSALS,
  type RetirementProposalsPort,
} from '@memory/application/ports/retirement-proposals.port';
import {
  TEAM_MEMORY_USE,
  type TeamMemoryUsePort,
} from '@memory/application/ports/team-memory-use.port';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { PayloadTypes } from '@platform/events/payload-types';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Leadership } from '@platform/redis/leadership';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import {
  CALIBRATION_REREADS,
  type CalibrationRereadsPort,
} from '@replays/application/ports/calibration-rereads.port';
import { CANARY_PATTERNS } from '@replays/application/ports/canary-patterns.port';
import {
  CONFIG_REVERTS,
  type ConfigRevertsPort,
} from '@replays/application/ports/config-reverts.port';
import { CORRECTED_RUNS } from '@replays/application/ports/corrected-runs.port';
import { PATTERN_AIMS } from '@replays/application/ports/pattern-aims.port';
import { PATTERN_SIGNALS } from '@replays/application/ports/pattern-signals.port';
import { SEARCH_ASK_TITLES } from '@replays/application/ports/search-ask-titles.port';
import { SEARCH_LESSONS } from '@replays/application/ports/search-lessons.port';
import {
  SEARCH_OUTCOMES,
  type SearchOutcomesPort,
} from '@replays/application/ports/search-outcomes.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { STATION_THEMES } from '@replays/application/ports/station-themes.port';
import {
  CLOCK,
  type ClockPort,
  WALL_CLOCK,
} from '@shared-kernel/application/ports/clock.port';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  OUTAGES,
  type OutagesPort,
} from '@shared-kernel/application/ports/outages.port';
import {
  TELEMETRY,
  type TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import {
  ENTRIES_APART,
  type EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import {
  FILED_TASKS,
  type FiledTasksPort,
} from '@work/application/ports/filed-tasks.port';
import {
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import {
  RUN_TOOL_USES,
  type RunToolUsesPort,
} from '@work/application/ports/run-tool-uses.port';
import {
  STATION_ASKS as WORK_STATION_ASKS,
  type StationAsksPort as WorkStationAsksPort,
} from '@work/application/ports/station-asks.port';
import {
  STATION_RUNS as WORK_STATION_RUNS,
  type StationRunsPort as WorkStationRunsPort,
} from '@work/application/ports/station-runs.port';
import {
  TASK_HISTORY,
  type TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import {
  TASK_RUN_OUTPUTS,
  type TaskRunOutputsPort,
} from '@work/application/ports/task-run-outputs.port';
import {
  TASK_RUN_TRAILS,
  type TaskRunTrailsPort,
} from '@work/application/ports/task-run-trails.port';
import {
  WORK_RUN_LOOKUP,
  type WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import {
  WORK_TASK_LOOKUP,
  type WorkTaskLookupPort,
} from '@work/application/ports/work-task-lookup.port';

const MAINTENANCE_EVENTS = Symbol('MAINTENANCE_EVENTS');

export const MAINTENANCE_CONTROLLERS: readonly Type[] = [
  MaintenanceController,
  RunnerMaintenanceController,
  AdminRunDigestsController,
  AdminUsageDetectionController,
];

export const MAINTENANCE_PROVIDERS: readonly Provider[] = [
  {
    provide: WORK,
    inject: [TASK_HISTORY, WORK_TASK_LOOKUP, FILED_TASKS, TASK_RUN_OUTPUTS],
    useFactory: (
      history: TaskHistoryPort,
      lookup: WorkTaskLookupPort,
      filed: FiledTasksPort,
      outputs: TaskRunOutputsPort,
    ) => new Work(history, lookup, filed, outputs),
  },
  {
    provide: HELD_RUNS,
    inject: [WORK_RUN_LOOKUP],
    useFactory: (runs: WorkRunLookupPort) => new HeldRuns(runs),
  },
  {
    provide: PEOPLE,
    inject: [WORKSPACE_ACCESS],
    useFactory: (access: WorkspaceAccessPort) => new People(access),
  },
  {
    provide: LINES,
    inject: [LINES_VIEW],
    useFactory: (lines: LinesViewPort) => new Lines(lines),
  },
  {
    provide: STORED_LINES,
    inject: [LINES_VIEW],
    useFactory: (lines: LinesViewPort) => new StoredLines(lines),
  },
  {
    provide: STATION_ICONS,
    inject: [LINES_VIEW],
    useFactory: (lines: LinesViewPort) => new StationIcons(lines),
  },
  {
    provide: PATTERN_NOTICES,
    inject: [NOTICES],
    useFactory: (notices: NoticesPort) => new PatternNotices(notices),
  },
  {
    provide: GROUPING_NOTICES,
    inject: [NOTICES],
    useFactory: (notices: NoticesPort) => new GroupingNotices(notices),
  },
  {
    provide: ROUTES,
    inject: [
      STATION_SEARCH_REQUESTS,
      PROPOSED_MEMORIES,
      RETIREMENT_PROPOSALS,
      CONFIG_REVERTS,
    ],
    useFactory: (
      searches: StationSearchRequestsPort,
      memories: ProposedMemoriesPort,
      retirements: RetirementProposalsPort,
      reverts: ConfigRevertsPort,
    ) => new Routes(searches, memories, retirements, reverts),
  },
  {
    provide: RUN_COUNTS,
    inject: [STATION_RUN_COUNTS],
    useFactory: (counts: StationRunCountsPort) => new RunCounts(counts),
  },
  {
    provide: CHANGE_OUTCOMES,
    inject: [CONFIG_CHANGE_VERDICTS],
    useFactory: (verdicts: ConfigChangeVerdictsPort) =>
      new ChangeOutcomes(verdicts),
  },
  {
    provide: USAGE_RUNS,
    inject: [STATION_RUN_USAGE, RUN_TOOL_USES],
    useFactory: (runs: StationRunUsagePort, tools: RunToolUsesPort) =>
      new UsageRuns(runs, tools),
  },
  {
    provide: HAND_OFFS,
    inject: [LINE_HAND_OFFS],
    useFactory: (runs: LineHandOffsPort) => new HandOffs(runs),
  },
  {
    provide: STATION_ASKS,
    inject: [WORK_STATION_ASKS],
    useFactory: (asks: WorkStationAsksPort) => new StationAsks(asks),
  },
  {
    provide: HANDED_OVER_CHECKS,
    inject: [STATION_WINDOW_RUNS, RUN_CHECK_FAILURES],
    useFactory: (runs: StationWindowRunsPort, checks: RunCheckFailuresPort) =>
      new HandedOverChecks(runs, checks),
  },
  {
    provide: RUN_TRAILS,
    inject: [TASK_RUN_TRAILS],
    useFactory: (trails: TaskRunTrailsPort) => new RunTrails(trails),
  },
  {
    provide: RUN_MEASURES,
    inject: [TASK_RUN_TRAILS],
    useFactory: (runs: TaskRunTrailsPort) => new RunMeasures(runs),
  },
  {
    provide: PatternSignals,
    inject: [
      RUN_TRAILS,
      RUN_MEASURES,
      PATTERNS,
      CORRECTIONS,
      USAGE_DIGESTS,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      trails: RunTrailsPort,
      measures: RunMeasuresPort,
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      digests: UsageDigestsPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new PatternSignals(
        trails,
        measures,
        patterns,
        corrections,
        digests,
        clock,
        logger,
      ),
  },
  {
    provide: PATTERN_SIGNALS,
    inject: [PatternSignals, LOGGER],
    useFactory: (signals: PatternSignals, logger: LoggerPort) =>
      new PatternSignalRuns(signals, logger),
  },
  {
    provide: PATTERN_AIMS,
    inject: [PATTERNS, CORRECTIONS, WORK, CLOCK],
    useFactory: (
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      work: WorkPort,
      clock: ClockPort,
    ) => new PatternAims(new FixReplayAims(patterns, corrections, work, clock)),
  },
  {
    provide: RUN_SUCCESS,
    inject: [RUN_FACTS_REFRESH],
    useFactory: (facts: RunFactsRefreshPort) => new RunSuccess(facts),
  },
  { provide: RUN_ENDING_CAUSES, useFactory: () => new RunEndings() },
  {
    provide: SEND_BACK_CAUSES,
    inject: [CORRECTIONS],
    useFactory: (corrections: CorrectionRepository) =>
      new SendBackCauses(corrections),
  },
  {
    provide: CORRECTED_RUNS,
    inject: [CORRECTIONS, WORK],
    useFactory: (corrections: CorrectionRepository, work: WorkPort) =>
      new CorrectedRuns(corrections, work),
  },
  {
    provide: STATION_THEMES,
    inject: [PATTERNS, CORRECTIONS, CLOCK, WALL_CLOCK],
    useFactory: (
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      clock: ClockPort,
      wall: ClockPort,
    ) => new StationThemes(patterns, corrections, clock, wall),
  },
  {
    provide: SEARCH_ASK_TITLES,
    inject: [PATTERNS],
    useFactory: (patterns: PatternRepository) => new SearchAskTitles(patterns),
  },
  {
    provide: CANARY_PATTERNS,
    inject: [PATTERNS, CORRECTIONS, PatternSignals],
    useFactory: (
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      signals: PatternSignals,
    ) =>
      new MaintenanceCanaryPatterns(
        new CanaryPatternReadings(patterns, corrections, signals),
      ),
  },
  {
    provide: MISSED_REVIEWS,
    inject: [PAST_REVIEWS],
    useFactory: (github: PastReviewsPort) => new MissedReviews(github),
  },
  {
    provide: RecordMissedReviews,
    inject: [
      MISSED_REVIEWS,
      CORRECTIONS,
      CORRECTIONS_WITHOUT_RUN,
      RecordCorrections,
      CorrectionRetractions,
      REVIEWS_BACKFILLED,
      WALL_CLOCK,
      LOGGER,
    ],
    useFactory: (
      missed: MissedReviewsPort,
      corrections: CorrectionRepository,
      withoutRun: CorrectionsWithoutRunPort,
      recording: RecordCorrections,
      retractions: CorrectionRetractions,
      backfilled: ReviewsBackfilledPort,
      wall: ClockPort,
      logger: LoggerPort,
    ) =>
      new RecordMissedReviews(
        missed,
        corrections,
        withoutRun,
        recording,
        retractions,
        backfilled,
        wall,
        logger,
      ),
  },
  {
    provide: RecordMissedReviewsWorker,
    inject: [RecordMissedReviews, Leadership, LOGGER],
    useFactory: (
      recording: RecordMissedReviews,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new RecordMissedReviewsWorker(recording, leadership, logger),
  },
  {
    provide: REVIEW_DISMISSALS,
    inject: [GITHUB_REVIEW_DISMISSALS],
    useFactory: (github: GitHubReviewDismissalsPort) =>
      new ReviewDismissals(github),
  },
  {
    provide: PULL_REQUEST_MERGES,
    inject: [PULL_REQUEST_SUMMARIES],
    useFactory: (summaries: PullRequestSummariesPort) =>
      new PullRequestMerges(summaries),
  },
  {
    provide: PUSHES_ON_BASE,
    inject: [BRANCH_PUSHES],
    useFactory: (pushes: BranchPushesPort) => new PushesOnBase(pushes),
  },
  {
    provide: FIX_CHECKS,
    inject: [CHECK_RUNS, PULL_REQUESTS],
    useFactory: (checkRuns: CheckRunsPort, pullRequests: PullRequestPort) =>
      new FixChecks(checkRuns, pullRequests),
  },
  {
    provide: FIX_CHANGES,
    inject: [PULL_REQUESTS],
    useFactory: (pullRequests: PullRequestPort) => new FixChanges(pullRequests),
  },
  {
    provide: CONFIG_APPLIES,
    inject: [APPLIED_COMMITS],
    useFactory: (applied: AppliedCommitsPort) => new ConfigApplies(applied),
  },
  {
    provide: RUN_CONFIGS,
    inject: [WORK_STATION_RUNS],
    useFactory: (runs: WorkStationRunsPort) => new RunConfigs(runs),
  },
  {
    provide: STATION_LIVE_CONFIGS,
    inject: [STATION_SEARCH_REQUESTS],
    useFactory: (searches: StationSearchRequestsPort) =>
      new StationLiveConfigs(searches),
  },
  {
    provide: STATION_RUNS,
    inject: [STATION_WINDOW_RUNS],
    useFactory: (runs: StationWindowRunsPort) => new StationRuns(runs),
  },
  {
    provide: USAGE_DIGESTS,
    inject: [DrizzleContext, STATION_RUNS, RUN_TRAILS],
    useFactory: (
      context: DrizzleContext,
      runs: StationRunsPort,
      trails: RunTrailsPort,
    ) => new DrizzleUsageDigests(context, runs, trails),
  },
  {
    provide: USAGE_MEMORIES,
    inject: [TEAM_MEMORY_USE, PROPOSED_MEMORIES, RETIREMENT_PROPOSALS],
    useFactory: (
      memories: TeamMemoryUsePort,
      proposals: ProposedMemoriesPort,
      retirements: RetirementProposalsPort,
    ) => new UsageMemories(memories, proposals, retirements),
  },
  {
    provide: CORRECTION_GROUPER,
    inject: [ASSIST_SESSIONS],
    useFactory: (sessions: AssistSessionsPort) =>
      new AssistCorrectionGrouper(sessions),
  },
  { provide: CORRECTIONS, useClass: DrizzleCorrectionRepository },
  { provide: REVIEWS_TO_REREAD, useClass: DrizzleReviewsToReread },
  { provide: CORRECTIONS_WITHOUT_RUN, useClass: DrizzleCorrectionsWithoutRun },
  { provide: REVIEWS_BACKFILLED, useClass: DrizzleReviewsBackfilled },
  {
    provide: PATTERNS,
    useClass: DrizzlePatternRepository,
  },
  { provide: TASK_GROUPINGS, useClass: DrizzleTaskGroupingRepository },
  { provide: GROUPING_SPENDS, useClass: DrizzleGroupingSpendRepository },
  {
    provide: REPOSITORY_REFUSALS,
    useClass: DrizzleRepositoryRefusalsRepository,
  },
  { provide: RUN_DIGESTS, useClass: DrizzleRunDigestRepository },
  { provide: LESSONS, useClass: DrizzleLessonRepository },
  {
    provide: STATION_CALIBRATIONS,
    inject: [CALIBRATION_REREADS],
    useFactory: (rereads: CalibrationRereadsPort) =>
      new StationCalibrations(rereads),
  },
  {
    provide: MAINTENANCE_SEARCH_OUTCOMES,
    inject: [SEARCH_OUTCOMES],
    useFactory: (outcomes: SearchOutcomesPort) => new SearchOutcomes(outcomes),
  },
  {
    provide: BriefLessons,
    inject: [LESSONS, PATTERNS, CLOCK],
    useFactory: (
      lessons: LessonRepository,
      patterns: PatternRepository,
      clock: ClockPort,
    ) => new BriefLessons(lessons, patterns, clock),
  },
  {
    provide: SEARCH_LESSONS,
    inject: [BriefLessons, LOGGER],
    useFactory: (lessons: BriefLessons, logger: LoggerPort) =>
      new SearchLessons(lessons, logger),
  },
  {
    provide: LearnLessons,
    inject: [
      LESSONS,
      PATTERNS,
      MAINTENANCE_SEARCH_OUTCOMES,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      lessons: LessonRepository,
      patterns: PatternRepository,
      outcomes: MaintenanceSearchOutcomesPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) => new LearnLessons(lessons, patterns, outcomes, ids, clock, transaction),
  },
  {
    provide: USAGE_DETECTION_SCHEDULES,
    useClass: DrizzleUsageDetectionScheduleRepository,
  },
  {
    provide: DigestRuns,
    inject: [RUN_TRAILS, RUN_DIGESTS, CLOCK, LOGGER, ERROR_REPORTS, OUTAGES],
    useFactory: (
      trails: RunTrailsPort,
      digests: RunDigestRepository,
      clock: ClockPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      outages: OutagesPort,
    ) =>
      new DigestRuns(
        trails,
        digests,
        clock,
        logger,
        reports,
        DIGEST_SHAPE,
        outages,
      ),
  },
  {
    provide: CatchUpRunDigests,
    inject: [DigestRuns, CLOCK, LOGGER],
    useFactory: (digesting: DigestRuns, clock: ClockPort, logger: LoggerPort) =>
      new CatchUpRunDigests(digesting, clock, logger),
  },
  {
    provide: PurgeRunDigests,
    inject: [RUN_DIGESTS, CLOCK],
    useFactory: (digests: RunDigestRepository, clock: ClockPort) =>
      new PurgeRunDigests(digests, clock),
  },
  {
    provide: MaintenanceAccess,
    inject: [PEOPLE],
    useFactory: (people: PeoplePort) => new MaintenanceAccess(people),
  },
  {
    provide: TeamPatterns,
    inject: [MaintenanceAccess, PATTERNS],
    useFactory: (access: MaintenanceAccess, patterns: PatternRepository) =>
      new TeamPatterns(access, patterns),
  },
  {
    provide: TeamCorrections,
    inject: [MaintenanceAccess, CORRECTIONS],
    useFactory: (
      access: MaintenanceAccess,
      corrections: CorrectionRepository,
    ) => new TeamCorrections(access, corrections),
  },
  {
    provide: CheckedRuns,
    inject: [HELD_RUNS, PATTERNS],
    useFactory: (runs: HeldRunsPort, patterns: PatternRepository) =>
      new CheckedRuns(runs, patterns),
  },
  {
    provide: PatternViews,
    inject: [
      CORRECTIONS,
      CORRECTIONS_WITHOUT_RUN,
      PATTERNS,
      LINES,
      RUN_COUNTS,
      WORK,
      USAGE_MEMORIES,
      STATION_ICONS,
      CLOCK,
    ],
    useFactory: (
      corrections: CorrectionRepository,
      withoutRun: CorrectionsWithoutRunPort,
      patterns: PatternRepository,
      lines: LinesPort,
      runs: RunCountsPort,
      work: WorkPort,
      memories: UsageMemoriesPort,
      icons: StationIconsPort,
      clock: ClockPort,
    ) =>
      new PatternViews(
        corrections,
        withoutRun,
        patterns,
        lines,
        runs,
        work,
        memories,
        icons,
        clock,
      ),
  },
  {
    provide: CorrectionRetractions,
    inject: [
      CORRECTIONS,
      TASK_GROUPINGS,
      REVIEW_DISMISSALS,
      RUN_SUCCESS,
      STATION_CALIBRATIONS,
      WORK,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      corrections: CorrectionRepository,
      groupings: TaskGroupingRepository,
      dismissals: ReviewDismissalsPort,
      success: RunSuccessPort,
      calibrations: StationCalibrationsPort,
      work: WorkPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new CorrectionRetractions(
        corrections,
        groupings,
        dismissals,
        success,
        calibrations,
        work,
        transaction,
        clock,
        logger,
      ),
  },
  {
    provide: BaseMovedCauses,
    inject: [WORK, PUSHES_ON_BASE],
    useFactory: (work: WorkPort, pushes: PushesOnBasePort) =>
      new BaseMovedCauses(work, pushes),
  },
  {
    provide: RecordCorrections,
    inject: [
      WORK,
      PEOPLE,
      LINES,
      CORRECTIONS,
      CORRECTIONS_WITHOUT_RUN,
      TASK_GROUPINGS,
      ID_GENERATOR,
      TRANSACTION,
      LOGGER,
      CLOCK,
      PULL_REQUEST_MERGES,
    ],
    useFactory: (
      work: WorkPort,
      people: PeoplePort,
      lines: LinesPort,
      corrections: CorrectionRepository,
      withoutRun: CorrectionsWithoutRunPort,
      groupings: TaskGroupingRepository,
      ids: IdGeneratorPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      clock: ClockPort,
      merges: PullRequestMergesPort,
    ) =>
      new RecordCorrections(
        work,
        people,
        lines,
        corrections,
        withoutRun,
        groupings,
        ids,
        transaction,
        logger,
        clock,
        merges,
      ),
  },
  {
    provide: GroupCorrections,
    inject: [
      TASK_GROUPINGS,
      CORRECTIONS,
      PATTERNS,
      GROUPING_SPENDS,
      CORRECTION_GROUPER,
      LINES,
      WORK,
      GROUPING_NOTICES,
      ID_GENERATOR,
      CLOCK,
      LOGGER,
      TRANSACTION,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      groupings: TaskGroupingRepository,
      corrections: CorrectionRepository,
      patterns: PatternRepository,
      spends: GroupingSpendRepository,
      grouper: CorrectionGrouperPort,
      lines: LinesPort,
      work: WorkPort,
      notices: GroupingNoticesPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      logger: LoggerPort,
      transaction: TransactionPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new GroupCorrections(
        groupings,
        corrections,
        patterns,
        spends,
        grouper,
        lines,
        work,
        notices,
        ids,
        clock,
        logger,
        transaction,
        reports,
        telemetry,
      ),
  },
  {
    provide: PatternFiling,
    inject: [
      PATTERNS,
      CORRECTIONS,
      LINES,
      WORK,
      ROUTES,
      BriefLessons,
      PatternLinking,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      lines: LinesPort,
      work: WorkPort,
      routes: RoutesPort,
      lessons: BriefLessons,
      linking: PatternLinking,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new PatternFiling(
        patterns,
        corrections,
        lines,
        work,
        routes,
        lessons,
        linking,
        clock,
        transaction,
      ),
  },
  {
    provide: PatternLinking,
    inject: [PATTERNS, LINES, GroupCorrections, CLOCK, TRANSACTION, LOGGER],
    useFactory: (
      patterns: PatternRepository,
      lines: LinesPort,
      grouping: GroupCorrections,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new PatternLinking(patterns, lines, grouping, clock, transaction, logger),
  },
  {
    provide: StationConfigChecks,
    inject: [
      LINES,
      FIX_CHANGES,
      STATION_RUNS,
      RUN_CONFIGS,
      CONFIG_APPLIES,
      LOGGER,
    ],
    useFactory: (
      lines: LinesPort,
      changes: FixChangesPort,
      runs: StationRunsPort,
      configs: RunConfigsPort,
      applies: ConfigAppliesPort,
      logger: LoggerPort,
    ) =>
      new StationConfigChecks(lines, changes, runs, configs, applies, logger),
  },
  {
    provide: AttributeCorrections,
    inject: [
      CORRECTIONS,
      PATTERNS,
      WORK,
      LINES,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ENTRIES_APART,
    ],
    useFactory: (
      corrections: CorrectionRepository,
      patterns: PatternRepository,
      work: WorkPort,
      lines: LinesPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) =>
      new AttributeCorrections(
        corrections,
        patterns,
        work,
        lines,
        clock,
        transaction,
        logger,
        apart,
      ),
  },
  {
    provide: ReadOutsideCauses,
    inject: [
      CORRECTIONS,
      PATTERNS,
      TASK_GROUPINGS,
      WORK,
      BaseMovedCauses,
      REPOSITORY_REFUSALS,
      GROUPING_NOTICES,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ENTRIES_APART,
    ],
    useFactory: (
      corrections: CorrectionRepository,
      patterns: PatternRepository,
      groupings: TaskGroupingRepository,
      work: WorkPort,
      causes: BaseMovedCauses,
      refusals: RepositoryRefusalsRepository,
      notices: GroupingNoticesPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) =>
      new ReadOutsideCauses(
        corrections,
        patterns,
        groupings,
        work,
        causes,
        refusals,
        notices,
        clock,
        transaction,
        logger,
        apart,
      ),
  },
  {
    provide: ReviewsInOwnWords,
    inject: [
      REVIEWS_TO_REREAD,
      CORRECTIONS,
      PATTERNS,
      TASK_GROUPINGS,
      WORK,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ENTRIES_APART,
    ],
    useFactory: (
      reviews: ReviewsToRereadRepository,
      corrections: CorrectionRepository,
      patterns: PatternRepository,
      groupings: TaskGroupingRepository,
      work: WorkPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) =>
      new ReviewsInOwnWords(
        reviews,
        corrections,
        patterns,
        groupings,
        work,
        clock,
        transaction,
        logger,
        apart,
      ),
  },
  {
    provide: OutsideChanges,
    inject: [
      PATTERNS,
      LINES,
      STATION_LIVE_CONFIGS,
      STATION_RUNS,
      RUN_COUNTS,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      patterns: PatternRepository,
      lines: LinesPort,
      live: StationLiveConfigsPort,
      runs: StationRunsPort,
      runCounts: RunCountsPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new OutsideChanges(
        patterns,
        lines,
        live,
        runs,
        runCounts,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: FollowThrough,
    inject: [
      PATTERNS,
      CORRECTIONS,
      RecordCorrections,
      WORK,
      ROUTES,
      StationConfigChecks,
      LINES,
      PatternFiling,
      RUN_COUNTS,
      CHANGE_OUTCOMES,
      PatternSignals,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ENTRIES_APART,
      PULL_REQUEST_MERGES,
    ],
    useFactory: (
      patterns: PatternRepository,
      corrections: CorrectionRepository,
      recording: RecordCorrections,
      work: WorkPort,
      routes: RoutesPort,
      configs: StationConfigChecks,
      lines: LinesPort,
      filing: PatternFiling,
      runCounts: RunCountsPort,
      outcomes: ChangeOutcomesPort,
      signals: PatternSignals,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
      merges: PullRequestMergesPort,
    ) =>
      new FollowThrough(
        patterns,
        corrections,
        recording,
        work,
        routes,
        configs,
        lines,
        filing,
        runCounts,
        outcomes,
        signals,
        clock,
        transaction,
        logger,
        apart,
        merges,
      ),
  },
  {
    provide: DetectUsagePatterns,
    inject: [
      PATTERNS,
      USAGE_RUNS,
      HAND_OFFS,
      HANDED_OVER_CHECKS,
      STATION_ASKS,
      USAGE_DIGESTS,
      USAGE_MEMORIES,
      CORRECTIONS,
      WORK,
      LINES,
      ID_GENERATOR,
      CLOCK,
      ERROR_REPORTS,
    ],
    useFactory: (
      patterns: PatternRepository,
      runs: UsageRunsPort,
      handOffs: HandOffsPort,
      checks: HandedOverChecksPort,
      asks: StationAsksPort,
      digests: UsageDigestsPort,
      memories: UsageMemoriesPort,
      corrections: CorrectionRepository,
      work: WorkPort,
      lines: LinesPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      reports: ErrorReportsPort,
    ) =>
      new DetectUsagePatterns(
        patterns,
        runs,
        handOffs,
        checks,
        asks,
        digests,
        memories,
        corrections,
        work,
        lines,
        ids,
        clock,
        reports,
      ),
  },
  {
    provide: UsageDetectionSchedules,
    inject: [
      USAGE_DETECTION_SCHEDULES,
      DetectUsagePatterns,
      LINES,
      STORED_LINES,
      RUN_TRAILS,
      WORK,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      schedules: UsageDetectionScheduleRepository,
      detection: DetectUsagePatterns,
      lines: LinesPort,
      storedLines: StoredLinesPort,
      trails: RunTrailsPort,
      work: WorkPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new UsageDetectionSchedules(
        schedules,
        detection,
        lines,
        storedLines,
        trails,
        work,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: PatternReactions,
    inject: [
      PATTERN_NOTICES,
      PatternFiling,
      WORK,
      LINES,
      FIX_CHECKS,
      PATTERNS,
      ROUTES,
      OutsideChanges,
      LOGGER,
    ],
    useFactory: (
      notices: PatternNoticesPort,
      filing: PatternFiling,
      work: WorkPort,
      lines: LinesPort,
      checks: FixChecksPort,
      patterns: PatternRepository,
      routes: RoutesPort,
      outside: OutsideChanges,
      logger: LoggerPort,
    ) =>
      new PatternReactions(
        notices,
        filing,
        work,
        lines,
        checks,
        patterns,
        routes,
        outside,
        logger,
      ),
  },
  {
    provide: FixProofs,
    inject: [
      PATTERNS,
      WORK,
      FIX_CHECKS,
      StationConfigChecks,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      patterns: PatternRepository,
      work: WorkPort,
      checks: FixChecksPort,
      configs: StationConfigChecks,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new FixProofs(
        patterns,
        work,
        checks,
        configs,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: EraseMaintenance,
    inject: [
      CORRECTIONS,
      CORRECTIONS_WITHOUT_RUN,
      PATTERNS,
      TASK_GROUPINGS,
      GROUPING_SPENDS,
      REPOSITORY_REFUSALS,
      RUN_DIGESTS,
      LESSONS,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      corrections: CorrectionRepository,
      withoutRun: CorrectionsWithoutRunPort,
      patterns: PatternRepository,
      groupings: TaskGroupingRepository,
      spends: GroupingSpendRepository,
      refusals: RepositoryRefusalsRepository,
      digests: RunDigestRepository,
      lessons: LessonRepository,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new EraseMaintenance(
        corrections,
        withoutRun,
        patterns,
        groupings,
        spends,
        refusals,
        digests,
        lessons,
        clock,
        transaction,
      ),
  },
  ...bindCommandHandler(FilePatternCommand, FilePatternHandler, [
    TeamPatterns,
    PatternFiling,
    MaintenanceAccess,
  ]),
  ...bindCommandHandler(UnlinkPatternCommand, UnlinkPatternHandler, [
    TeamPatterns,
    PatternLinking,
  ]),
  ...bindCommandHandler(DismissPatternCommand, DismissPatternHandler, [
    TeamPatterns,
    PATTERNS,
    WORK,
    CLOCK,
    TRANSACTION,
  ]),
  ...bindCommandHandler(RetractCorrectionCommand, RetractCorrectionHandler, [
    TeamCorrections,
    CorrectionRetractions,
    CORRECTIONS,
  ]),
  ...bindCommandHandler(SweepLineUsageCommand, SweepLineUsageHandler, [
    MaintenanceAccess,
    LINES,
    UsageDetectionSchedules,
  ]),
  ...bindCommandHandler(RebuildRunDigestsCommand, RebuildRunDigestsHandler, [
    DigestRuns,
  ]),
  ...bindCommandHandler(RecordHistoryCheckCommand, RecordHistoryCheckHandler, [
    CheckedRuns,
    PATTERNS,
    CLOCK,
  ]),
  ...bindQueryHandler(ListLinePatternsQuery, ListLinePatternsHandler, [
    MaintenanceAccess,
    LINES,
    PATTERNS,
    PatternViews,
  ]),
  ...bindQueryHandler(ReadGroupingSpendQuery, ReadGroupingSpendHandler, [
    MaintenanceAccess,
    GROUPING_SPENDS,
    TASK_GROUPINGS,
    LINES,
    CLOCK,
  ]),
  ...bindQueryHandler(ListLessonsQuery, ListLessonsHandler, [
    MaintenanceAccess,
    LESSONS,
  ]),
  ...bindQueryHandler(SearchTeamPatternsQuery, SearchTeamPatternsHandler, [
    MaintenanceAccess,
    PATTERNS,
  ]),
  ...bindQueryHandler(ReadPatternQuery, ReadPatternHandler, [
    TeamPatterns,
    PatternViews,
    MaintenanceAccess,
  ]),
  ...bindQueryHandler(ReadPatternTaskDraftQuery, ReadPatternTaskDraftHandler, [
    TeamPatterns,
    PatternFiling,
  ]),
  ...bindQueryHandler(ReadTaskMaintenanceQuery, ReadTaskMaintenanceHandler, [
    MaintenanceAccess,
    WORK,
    PATTERNS,
    PatternViews,
  ]),
  ...bindQueryHandler(ListTaskCorrectionsQuery, ListTaskCorrectionsHandler, [
    MaintenanceAccess,
    WORK,
    CORRECTIONS,
  ]),
  ...bindQueryHandler(ReadCheckCorrectionsQuery, ReadCheckCorrectionsHandler, [
    CheckedRuns,
    CORRECTIONS,
  ]),
  {
    provide: PendingJobWorker,
    inject: [
      CatchUpRunDigests,
      AttributeCorrections,
      ReadOutsideCauses,
      ReviewsInOwnWords,
      GroupCorrections,
      OutsideChanges,
      FollowThrough,
      UsageDetectionSchedules,
      PurgeRunDigests,
      PatternLinking,
      LOGGER,
    ],
    useFactory: (
      catchingUp: CatchUpRunDigests,
      attributing: AttributeCorrections,
      reading: ReadOutsideCauses,
      rewording: ReviewsInOwnWords,
      grouping: GroupCorrections,
      outside: OutsideChanges,
      following: FollowThrough,
      detecting: UsageDetectionSchedules,
      purging: PurgeRunDigests,
      linking: PatternLinking,
      logger: LoggerPort,
    ) =>
      new PendingJobWorker(
        [
          catchingUp,
          attributing,
          reading,
          rewording,
          grouping,
          // Before the sweep asks refused searches again, so a pattern an outside change fixed is not searched.
          outside,
          following,
          detecting,
          purging,
          linking,
        ],
        logger,
      ),
  },
  {
    provide: MAINTENANCE_EVENTS,
    inject: [
      PayloadTypes,
      EventSubscribers,
      RecordCorrections,
      GroupCorrections,
      FollowThrough,
      PatternReactions,
      EraseMaintenance,
      DigestRuns,
      FixProofs,
      LearnLessons,
      UsageDetectionSchedules,
      CorrectionRetractions,
    ],
    useFactory: (
      types: PayloadTypes,
      subscribers: EventSubscribers,
      recording: RecordCorrections,
      grouping: GroupCorrections,
      following: FollowThrough,
      reactions: PatternReactions,
      erasing: EraseMaintenance,
      digesting: DigestRuns,
      proofs: FixProofs,
      learning: LearnLessons,
      detecting: UsageDetectionSchedules,
      retractions: CorrectionRetractions,
    ) => {
      types.register('maintenance', MAINTENANCE_PAYLOAD_TYPES);
      subscribers.register(
        maintenanceSubscribers(
          recording,
          grouping,
          following,
          reactions,
          erasing,
          digesting,
          proofs,
          learning,
          detecting,
          retractions,
        ),
      );
      return true;
    },
  },
];
