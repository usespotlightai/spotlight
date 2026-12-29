import {
  ASSIST_SESSION_LABELS,
  type AssistSessionLabelsPort,
} from '@assist/application/ports/assist-session-labels.port';
import {
  ASSIST_SESSION_WAITS,
  type AssistSessionWaitsPort,
} from '@assist/application/ports/assist-session-waits.port';
import {
  ASSIST_SESSIONS,
  type AssistSessionsPort,
  type AssistWithdrawalsPort,
} from '@assist/application/ports/assist-sessions.port';
import {
  HELD_RUN_STACKS,
  type HeldRunStacksPort,
} from '@change-review/application/ports/held-run-stacks.port';
import {
  PULL_REQUEST_CHANGES,
  type PullRequestChangesPort,
} from '@change-review/application/ports/pull-request-changes.port';
import {
  RUN_CHANGE_CHECKS,
  type RunChangeChecksPort,
} from '@change-review/application/ports/run-change-checks.port';
import {
  TRIAL_RECHECKS,
  type TrialRechecksPort,
} from '@change-review/application/ports/trial-rechecks.port';
import {
  STATION_SOURCE_EDITS,
  type StationSourceEditsPort,
} from '@configuration/application/ports/station-source-edits.port';
import {
  TEAM_CONFIGURATION,
  type TeamConfigurationPort,
} from '@configuration/application/ports/team-configuration.port';
import {
  TEAM_JUDGE_READINGS,
  type TeamJudgeReadingsPort,
} from '@configuration/application/ports/team-judge-readings.port';
import {
  BRANCH_ACTIVITY,
  type BranchActivityPort,
} from '@github/application/ports/branch-activity.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_CONTENTS,
  type RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import {
  REPOSITORY_SETTINGS,
  type RepositorySettingsPort,
} from '@github/application/ports/repository-settings.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { JUDGE_CHANGES } from '@insights/application/ports/judge-changes.port';
import {
  LINE_RUN_SPEND,
  type LineRunSpendPort,
} from '@insights/application/ports/line-run-spend.port';
import {
  RUN_ACCEPTANCE,
  type RunAcceptancePort,
} from '@insights/application/ports/run-acceptance.port';
import { STATION_CONFIG_PULL_REQUESTS } from '@insights/application/ports/station-config-pull-requests.port';
import {
  STATION_CONFIG_RUNS,
  type StationConfigRunsPort,
} from '@insights/application/ports/station-config-runs.port';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import { DropReplaySetEntryCommand } from '@replays/application/commands/drop-replay-set-entry.command';
import { DropReplaySetEntryHandler } from '@replays/application/commands/handlers/drop-replay-set-entry.handler';
import { OpenLeftCandidatePullRequestHandler } from '@replays/application/commands/handlers/open-left-candidate-pull-request.handler';
import { ProposeCeilingRaiseHandler } from '@replays/application/commands/handlers/propose-ceiling-raise.handler';
import { ProposeJudgeDraftHandler } from '@replays/application/commands/handlers/propose-judge-draft.handler';
import { ProposeSearchCandidateHandler } from '@replays/application/commands/handlers/propose-search-candidate.handler';
import { RecordFailureCauseHandler } from '@replays/application/commands/handlers/record-failure-cause.handler';
import { SendHeldJudgeProposalHandler } from '@replays/application/commands/handlers/send-held-judge-proposal.handler';
import { StartReplayCheckHandler } from '@replays/application/commands/handlers/start-replay-check.handler';
import { StartStationCalibrationHandler } from '@replays/application/commands/handlers/start-station-calibration.handler';
import { StopReplayCheckHandler } from '@replays/application/commands/handlers/stop-replay-check.handler';
import { StopSearchHandler } from '@replays/application/commands/handlers/stop-search.handler';
import { StopStationCalibrationHandler } from '@replays/application/commands/handlers/stop-station-calibration.handler';
import { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import { ProposeCeilingRaiseCommand } from '@replays/application/commands/propose-ceiling-raise.command';
import { ProposeJudgeDraftCommand } from '@replays/application/commands/propose-judge-draft.command';
import { ProposeSearchCandidateCommand } from '@replays/application/commands/propose-search-candidate.command';
import { RecordFailureCauseCommand } from '@replays/application/commands/record-failure-cause.command';
import { SendHeldJudgeProposalCommand } from '@replays/application/commands/send-held-judge-proposal.command';
import { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import { StartStationCalibrationCommand } from '@replays/application/commands/start-station-calibration.command';
import { StopReplayCheckCommand } from '@replays/application/commands/stop-replay-check.command';
import { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import { StopStationCalibrationCommand } from '@replays/application/commands/stop-station-calibration.command';
import { REPLAYS_EVENT_MAPPERS } from '@replays/application/integration-events/replays.event-mappers';
import {
  CALIBRATION_REREADS,
  type CalibrationRereadsPort,
} from '@replays/application/ports/calibration-rereads.port';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import {
  CHANGE_JUDGE,
  type ChangeJudgePort,
} from '@replays/application/ports/change-judge.port';
import {
  CHANGE_REVIEW,
  type ChangeReviewPort,
} from '@replays/application/ports/change-review.port';
import {
  CONFIG_REPOSITORY,
  type ConfigRepositoryPort,
} from '@replays/application/ports/config-repository.port';
import { CONFIG_REVERTS } from '@replays/application/ports/config-reverts.port';
import {
  CORRECTED_RUNS,
  type CorrectedRunsPort,
} from '@replays/application/ports/corrected-runs.port';
import { DEPENDENCY_FACTS } from '@replays/application/ports/dependency-facts.port';
import {
  HARNESS_MODELS,
  type HarnessModelsPort,
} from '@replays/application/ports/harness-models.port';
import { HASH, type HashPort } from '@replays/application/ports/hash.port';
import {
  INSIGHTS,
  type InsightsPort,
} from '@replays/application/ports/insights.port';
import {
  JUDGED_RUNS,
  type JudgedRunsPort,
} from '@replays/application/ports/judged-runs.port';
import {
  JUDGES,
  type JudgesPort,
} from '@replays/application/ports/judges.port';
import {
  JUDGING_WAITS,
  type JudgingWaitsPort,
} from '@replays/application/ports/judging-waits.port';
import {
  LINES as REPLAYS_LINES,
  type LinesPort as ReplaysLinesPort,
} from '@replays/application/ports/lines.port';
import {
  LIVE_CONFIG_RUNS,
  type LiveConfigRunsPort,
} from '@replays/application/ports/live-config-runs.port';
import {
  LIVE_SPEND,
  type LiveSpendPort,
} from '@replays/application/ports/live-spend.port';
import {
  PAIR_JUDGE,
  type PairJudgePort,
} from '@replays/application/ports/pair-judge.port';
import {
  PATTERN_AIMS,
  type PatternAimsPort,
} from '@replays/application/ports/pattern-aims.port';
import {
  PATTERN_SIGNALS,
  type PatternSignalsPort,
} from '@replays/application/ports/pattern-signals.port';
import {
  PEOPLE,
  type PeoplePort,
} from '@replays/application/ports/people.port';
import { PLANNED_HOOKS } from '@replays/application/ports/planned-hooks.port';
import {
  PULL_REQUEST_HEADS,
  type PullRequestHeadsPort,
} from '@replays/application/ports/pull-request-heads.port';
import {
  PULLED_CHANGES,
  type PulledChangesPort,
} from '@replays/application/ports/pulled-changes.port';
import {
  REPLAY_START_HOOKS,
  type ReplayStartHooksPort,
} from '@replays/application/ports/replay-start-hooks.port';
import { REPLAYED_CANDIDATES_READER } from '@replays/application/ports/replayed-candidates-reader.port';
import {
  RUNNER_SLOTS,
  type RunnerSlotsPort,
} from '@replays/application/ports/runner-slots.port';
import { RUNS, type RunsPort } from '@replays/application/ports/runs.port';
import { SEARCH_ASK_TITLES } from '@replays/application/ports/search-ask-titles.port';
import {
  SEARCH_LESSONS,
  type SearchLessonsPort,
} from '@replays/application/ports/search-lessons.port';
import {
  SEARCH_NOTICES,
  type SearchNoticesPort,
} from '@replays/application/ports/search-notices.port';
import { SEARCH_OUTCOMES } from '@replays/application/ports/search-outcomes.port';
import {
  SIDE_BY_SIDE_JUDGE_SESSIONS,
  type SideBySideJudgeSessionsPort,
} from '@replays/application/ports/side-by-side-judge-sessions.port';
import {
  STARTING_POINT_HOLDS as REPLAYS_STARTING_POINT_HOLDS,
  type StartingPointHoldsPort as ReplaysStartingPointHoldsPort,
} from '@replays/application/ports/starting-point-holds.port';
import {
  STATION_CONFIG_CANDIDATES as REPLAYS_STATION_CONFIG_CANDIDATES,
  type StationConfigCandidatesPort as ReplaysStationConfigCandidatesPort,
} from '@replays/application/ports/station-config-candidates.port';
import { STATION_HISTORY } from '@replays/application/ports/station-history.port';
import { STATION_SEARCH_REQUESTS } from '@replays/application/ports/station-search-requests.port';
import {
  STATION_SOURCE_EDITOR,
  type StationSourceEditorPort,
} from '@replays/application/ports/station-source-editor.port';
import {
  STATION_THEMES,
  type StationThemesPort,
} from '@replays/application/ports/station-themes.port';
import {
  STATION_TRIALS,
  type StationTrialsPort,
} from '@replays/application/ports/station-trials.port';
import {
  TRIALABLE_RUNS as REPLAYS_TRIALABLE_RUNS,
  type TrialableRunsPort as ReplaysTrialableRunsPort,
} from '@replays/application/ports/trialable-runs.port';
import { ListRunningSearchesHandler } from '@replays/application/queries/handlers/list-running-searches.handler';
import { ReadCalibrationPlanHandler } from '@replays/application/queries/handlers/read-calibration-plan.handler';
import { ReadReplayCheckHandler } from '@replays/application/queries/handlers/read-replay-check.handler';
import { ReadReplaySetHandler } from '@replays/application/queries/handlers/read-replay-set.handler';
import { ReadReplayedCandidatesHandler } from '@replays/application/queries/handlers/read-replayed-candidates.handler';
import { ReadSearchViewHandler } from '@replays/application/queries/handlers/read-search-view.handler';
import { ReadStationCalibrationHandler } from '@replays/application/queries/handlers/read-station-calibration.handler';
import { ReadStationRunningReplaysHandler } from '@replays/application/queries/handlers/read-station-running-replays.handler';
import { ReadStationSearchabilityHandler } from '@replays/application/queries/handlers/read-station-searchability.handler';
import { ListRunningSearchesQuery } from '@replays/application/queries/list-running-searches.query';
import { ReadCalibrationPlanQuery } from '@replays/application/queries/read-calibration-plan.query';
import { ReadReplayCheckQuery } from '@replays/application/queries/read-replay-check.query';
import { ReadReplaySetQuery } from '@replays/application/queries/read-replay-set.query';
import { ReadReplayedCandidatesQuery } from '@replays/application/queries/read-replayed-candidates.query';
import { ReadSearchViewQuery } from '@replays/application/queries/read-search-view.query';
import { ReadStationCalibrationQuery } from '@replays/application/queries/read-station-calibration.query';
import { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import { ReadStationSearchabilityQuery } from '@replays/application/queries/read-station-searchability.query';
import { SearchVisibilities } from '@replays/application/queries/search-visibilities';
import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { AskedPushes } from '@replays/application/services/asked-pushes.service';
import { AutoSearches } from '@replays/application/services/auto-searches.service';
import { CalibrationWaits } from '@replays/application/services/calibration-waits.service';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { ChangeJudge } from '@replays/application/services/change-judge.service';
import { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import { CloseStaleConfigPullRequests } from '@replays/application/services/close-stale-config-pull-requests.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import { ConfigReverts } from '@replays/application/services/config-reverts.service';
import { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { DeleteChangeJudgings } from '@replays/application/services/delete-change-judgings.service';
import { DeleteConfigPullRequests } from '@replays/application/services/delete-config-pull-requests.service';
import { DeleteLineSearchBudgets } from '@replays/application/services/delete-line-search-budgets.service';
import { DeleteReplayChecks } from '@replays/application/services/delete-replay-checks.service';
import { DeleteReplayRunDecisions } from '@replays/application/services/delete-replay-run-decisions.service';
import { DeleteReplays } from '@replays/application/services/delete-replays.service';
import { DeleteSearches } from '@replays/application/services/delete-searches.service';
import { DeleteSideBySideJudgings } from '@replays/application/services/delete-side-by-side-judgings.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { DispatchSearchIteration } from '@replays/application/services/dispatch-search-iteration.service';
import { EnsureCheckBaselines } from '@replays/application/services/ensure-check-baselines.service';
import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import { HoldOutSearch } from '@replays/application/services/hold-out-search.service';
import { HoldSetStartingPoints } from '@replays/application/services/hold-set-starting-points.service';
import { JudgeBudgetWakes } from '@replays/application/services/judge-budget-wakes.service';
import { JudgeOwnWork } from '@replays/application/services/judge-own-work.service';
import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import { JudgedCeilings } from '@replays/application/services/judged-ceilings.service';
import { JudgingPrices } from '@replays/application/services/judging-prices.service';
import { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import { KeepReplaySets } from '@replays/application/services/keep-replay-sets.service';
import { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { PairJudge } from '@replays/application/services/pair-judge.service';
import { PairReplayEntries } from '@replays/application/services/pair-replay-entries.service';
import { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { PlannedRunMemories } from '@replays/application/services/planned-run-memories.service';
import { PlannedStartHooks } from '@replays/application/services/planned-start-hooks.service';
import { PurgeOrphanedReplayRunDecisions } from '@replays/application/services/purge-orphaned-replay-run-decisions.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import { ReconcileConfigPullRequests } from '@replays/application/services/reconcile-config-pull-requests.service';
import { RecordJudgeSpend } from '@replays/application/services/record-judge-spend.service';
import { RecordLineChange } from '@replays/application/services/record-line-change.service';
import { RecordReplayChangeReview } from '@replays/application/services/record-replay-change-review.service';
import { RecordReplayPairVerdict } from '@replays/application/services/record-replay-pair-verdict.service';
import { RecordReplayRunEnding } from '@replays/application/services/record-replay-run-ending.service';
import { RecordReplayRunUsage } from '@replays/application/services/record-replay-run-usage.service';
import { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import { RecordSkippedHooks } from '@replays/application/services/record-skipped-hooks.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { ReleaseHeldJudgings } from '@replays/application/services/release-held-judgings.service';
import { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import { ReplayRunDispatch } from '@replays/application/services/replay-run-dispatch.service';
import { ReplaySetViews } from '@replays/application/services/replay-set-views.service';
import { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { ReplaysRunLabels } from '@replays/application/services/replays-run-labels.service';
import { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import { RequestReplayJudging } from '@replays/application/services/request-replay-judging.service';
import { RequestReplayRecheck } from '@replays/application/services/request-replay-recheck.service';
import { RequestReplayRejudging } from '@replays/application/services/request-replay-rejudging.service';
import { RequestReplaySideBySideJudging } from '@replays/application/services/request-replay-side-by-side-judging.service';
import { RequestSideBySideJudging } from '@replays/application/services/request-side-by-side-judging.service';
import { ResumePausedCalibrations } from '@replays/application/services/resume-paused-calibrations.service';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import { SearchOutcomes } from '@replays/application/services/search-outcomes.service';
import { SearchReplaysToReuse } from '@replays/application/services/search-replays-to-reuse.service';
import { SearchRunDispatch } from '@replays/application/services/search-run-dispatch.service';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { SetStations } from '@replays/application/services/set-stations.service';
import { SetUsage } from '@replays/application/services/set-usage.service';
import { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { SizeSeedCalibrations } from '@replays/application/services/size-seed-calibrations.service';
import { SourceDrifts } from '@replays/application/services/source-drifts.service';
import { StartCanary } from '@replays/application/services/start-canary.service';
import { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import { StopFailedChecks } from '@replays/application/services/stop-failed-checks.service';
import { StopMispricedCalibrations } from '@replays/application/services/stop-mispriced-calibrations.service';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import { TestStationChange } from '@replays/application/services/test-station-change.service';
import { TurnOffSearches } from '@replays/application/services/turn-off-searches.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { WakeUnneededJudgings } from '@replays/application/services/wake-unneeded-judgings.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ReplaysSessionLabels } from '@replays/infrastructure/acl/assist-session-labels';
import { ChangeReview } from '@replays/infrastructure/acl/change-review.adapter';
import { TestStationChangeExtension } from '@replays/infrastructure/acl/chat-tool-extension.adapter';
import { ConfigRepository } from '@replays/infrastructure/acl/config-repository.adapter';
import { ConfigurationStationSourceEditor } from '@replays/infrastructure/acl/configuration-station-source.editor';
import { DependencyFactsReader } from '@replays/infrastructure/acl/dependency-facts.adapter';
import { HarnessModels } from '@replays/infrastructure/acl/harness-models.adapter';
import { Insights } from '@replays/infrastructure/acl/insights.adapter';
import { JudgedRuns } from '@replays/infrastructure/acl/judged-runs.adapter';
import { Judges } from '@replays/infrastructure/acl/judges.adapter';
import { Lines } from '@replays/infrastructure/acl/lines.adapter';
import { LiveConfigRuns } from '@replays/infrastructure/acl/live-config-runs.adapter';
import { LiveSpend } from '@replays/infrastructure/acl/live-spend.adapter';
import { People } from '@replays/infrastructure/acl/people.adapter';
import { PlannedHooksReader } from '@replays/infrastructure/acl/planned-hooks.adapter';
import { PullRequestHeads } from '@replays/infrastructure/acl/pull-request-heads.adapter';
import { PulledChanges } from '@replays/infrastructure/acl/pulled-changes.adapter';
import { ReplayRunStartGate } from '@replays/infrastructure/acl/replay-run-start-gate';
import { ReplayStartHooks } from '@replays/infrastructure/acl/replay-start-hooks.adapter';
import { RunnerSlots } from '@replays/infrastructure/acl/runner-slots.adapter';
import { Runs } from '@replays/infrastructure/acl/runs.adapter';
import { SearchNotices } from '@replays/infrastructure/acl/search-notices.adapter';
import { StartingPointHolds } from '@replays/infrastructure/acl/starting-point-holds.adapter';
import { StationConfigCandidates } from '@replays/infrastructure/acl/station-config-candidates.adapter';
import { StationHistory } from '@replays/infrastructure/acl/station-history.adapter';
import { StationTrials } from '@replays/infrastructure/acl/station-trials.adapter';
import { ReplaysTraceScopes } from '@replays/infrastructure/acl/trace-scopes.adapter';
import { TrialableRuns } from '@replays/infrastructure/acl/trialable-runs.adapter';
import { REPLAYS_PAYLOAD_TYPES } from '@replays/infrastructure/events/replays-payload-types';
import { Sha256Hash } from '@replays/infrastructure/hashing/sha256-hash';
import { AssistChangeJudge } from '@replays/infrastructure/judging/assist-change-judge';
import { AssistJudgingWaits } from '@replays/infrastructure/judging/assist-judging-waits';
import { AssistSideBySideJudge } from '@replays/infrastructure/judging/assist-side-by-side-judge';
import { DrizzleJudgeBudgetWaits } from '@replays/infrastructure/persistence/drizzle/ledgers/judge-budget-waits.ledger';
import { DrizzleJudgeRefusals } from '@replays/infrastructure/persistence/drizzle/ledgers/judge-refusals.ledger';
import { DrizzleReplayJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/replay-judge-spends.ledger';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleJudgeChanges } from '@replays/infrastructure/persistence/drizzle/readers/judge-changes.reader';
import { DrizzleReplayedCandidatesReader } from '@replays/infrastructure/persistence/drizzle/readers/replayed-candidates.reader';
import { DrizzleStationConfigPullRequests } from '@replays/infrastructure/persistence/drizzle/readers/station-config-pull-requests.reader';
import { DrizzleCanaryRepository } from '@replays/infrastructure/persistence/drizzle/repositories/canary.repository';
import { DrizzleCandidateRepository } from '@replays/infrastructure/persistence/drizzle/repositories/candidate.repository';
import { DrizzleChangeJudgingRepository } from '@replays/infrastructure/persistence/drizzle/repositories/change-judging.repository';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import {
  DrizzleJudgeProposalRepository,
  DrizzleJudgeProposalSpends,
} from '@replays/infrastructure/persistence/drizzle/repositories/judge-proposal.repository';
import { DrizzleLineSearchBudgetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/line-search-budget.repository';
import { DrizzleOwnWorkJudgmentRepository } from '@replays/infrastructure/persistence/drizzle/repositories/own-work-judgment.repository';
import { DrizzleReplayCheckRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-check.repository';
import { DrizzleReplayRunDecisionRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-run-decision.repository';
import { DrizzleReplaySetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-set.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { DrizzleSideBySideJudgingRepository } from '@replays/infrastructure/persistence/drizzle/repositories/side-by-side-judging.repository';
import { DrizzleStationCalibrationRepository } from '@replays/infrastructure/persistence/drizzle/repositories/station-calibration.repository';
import { DrizzleStationSearchScheduleRepository } from '@replays/infrastructure/persistence/drizzle/repositories/station-search-schedule.repository';
import { replaysSubscribers } from '@replays/presentation/events/replays.subscribers';
import { ReplayChecksController } from '@replays/presentation/http/controllers/replay-checks.controller';
import { ReplaySetsController } from '@replays/presentation/http/controllers/replay-sets.controller';
import { ReplayedCandidatesController } from '@replays/presentation/http/controllers/replayed-candidates.controller';
import { RunnerFailureCausesController } from '@replays/presentation/http/controllers/runner-failure-causes.controller';
import { RunnerSearchCandidatesController } from '@replays/presentation/http/controllers/runner-search-candidates.controller';
import { RunnerSearchViewController } from '@replays/presentation/http/controllers/runner-search-view.controller';
import { SearchesController } from '@replays/presentation/http/controllers/searches.controller';
import { StationCalibrationsController } from '@replays/presentation/http/controllers/station-calibrations.controller';
import { StationRunningReplaysController } from '@replays/presentation/http/controllers/station-running-replays.controller';
import {
  RUNNER_READER,
  type RunnerReaderPort,
} from '@runners/application/ports/runner-reader.port';
import {
  RUNNER_READINESS,
  type RunnerReadinessPort,
} from '@runners/application/ports/runner-readiness.port';
import {
  HARNESS_COMMANDS,
  type HarnessCommandsPort,
} from '@runs/application/ports/harness-commands.port';
import {
  QUEUED_WAITS,
  type QueuedWaitsPort,
} from '@runs/application/ports/queued-waits.port';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import {
  RUN_LEASES,
  type RunLeasesPort,
} from '@runs/application/ports/run-leases.port';
import {
  RUN_REQUESTER_LABELS,
  type RunRequesterLabelsPort,
} from '@runs/application/ports/run-requester-labels.port';
import {
  RUN_START_GATES,
  type RunStartGatesPort,
} from '@runs/application/ports/run-start-gates.port';
import {
  RUNS as WORK_RUNS,
  type RunsPort as WorkRunsPort,
} from '@runs/application/ports/runs.port';
import {
  STARTING_POINT_HOLDS,
  type StartingPointHoldsPort,
} from '@runs/application/ports/starting-point-holds.port';
import {
  SECRET_USES,
  type SecretUsesPort,
} from '@secrets/application/ports/secret-uses.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import { IDEMPOTENT_LOOKUPS } from '@shared-kernel/application/ports/idempotent-lookups.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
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
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  CHAT_TOOL_EXTENSIONS,
  type ChatToolExtensionsPort,
} from '@work/application/ports/chat-tool-extensions.port';
import {
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import {
  RUN_EVIDENCE,
  type RunEvidencePort,
} from '@work/application/ports/run-evidence.port';
import {
  STATION_CONFIG_CANDIDATES,
  type StationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';
import {
  STATION_HISTORY as WORK_STATION_HISTORY,
  type StationHistoryPort as WorkStationHistoryPort,
} from '@work/application/ports/station-history.port';
import {
  STATION_PLACEMENTS,
  type StationPlacementsPort,
} from '@work/application/ports/station-placements.port';
import {
  STATION_TRIALS as WORK_STATION_TRIALS,
  type StationTrialsPort as WorkStationTrialsPort,
} from '@work/application/ports/station-trials.port';
import {
  TRACE_SCOPES,
  type TraceScopesPort,
} from '@work/application/ports/trace-scopes.port';
import { TRIAL_PLANNED_MEMORIES } from '@work/application/ports/trial-planned-memories.port';
import {
  TRIAL_START_HOOKS,
  type TrialStartHooksPort,
} from '@work/application/ports/trial-start-hooks.port';
import {
  TRIALABLE_RUNS,
  type TrialableRunsPort,
} from '@work/application/ports/trialable-runs.port';

const REPLAYS_EVENTS = Symbol('REPLAYS_EVENTS');

export const REPLAYS_CONTROLLERS: readonly Type[] = [
  ReplayChecksController,
  RunnerSearchCandidatesController,
  RunnerFailureCausesController,
  RunnerSearchViewController,
  ReplayedCandidatesController,
  ReplaySetsController,
  SearchesController,
  StationCalibrationsController,
  StationRunningReplaysController,
];

export const REPLAYS_PROVIDERS: readonly Provider[] = [
  {
    provide: ReplaysSessionLabels,
    inject: [ASSIST_SESSION_LABELS],
    useFactory: (labels: AssistSessionLabelsPort) => {
      const source = new ReplaysSessionLabels();

      labels.register(source);

      return source;
    },
  },
  {
    provide: ReplaysRunLabels,
    inject: [RUN_REQUESTER_LABELS],
    useFactory: (labels: RunRequesterLabelsPort) => {
      const source = new ReplaysRunLabels();

      labels.register(source);

      return source;
    },
  },
  {
    provide: SearchVisibilities,
    inject: [
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleReplayRepository,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      replays: DrizzleReplayRepository,
    ) => new SearchVisibilities(searches, candidates, replays),
  },
  {
    provide: ReplaysTraceScopes,
    inject: [TRACE_SCOPES, SearchVisibilities],
    useFactory: (scopes: TraceScopesPort, visibilities: SearchVisibilities) => {
      const source = new ReplaysTraceScopes(visibilities);

      scopes.register(source);

      return source;
    },
  },
  DrizzleReplayRunDecisionRepository,
  {
    provide: RUNS,
    inject: [WORK_RUNS, RUN_FACTS, QUEUED_WAITS, RUN_LEASES, HARNESS_COMMANDS],
    useFactory: (
      runs: WorkRunsPort,
      facts: RunFactsPort,
      waits: QueuedWaitsPort,
      leases: RunLeasesPort,
      commands: HarnessCommandsPort,
    ) => new Runs(runs, facts, waits, leases, commands),
  },
  {
    provide: STATION_TRIALS,
    inject: [WORK_STATION_TRIALS],
    useFactory: (trials: WorkStationTrialsPort) => new StationTrials(trials),
  },
  {
    provide: RUNNER_SLOTS,
    inject: [RUNNER_READINESS],
    useFactory: (readiness: RunnerReadinessPort) => new RunnerSlots(readiness),
  },
  {
    provide: HARNESS_MODELS,
    inject: [RUNNER_READER],
    useFactory: (runners: RunnerReaderPort) => new HarnessModels(runners),
  },
  {
    provide: REPLAY_START_HOOKS,
    inject: [TRIAL_START_HOOKS],
    useFactory: (hooks: TrialStartHooksPort) => new ReplayStartHooks(hooks),
  },
  {
    provide: PlannedStartHooks,
    inject: [
      REPLAY_START_HOOKS,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
    ],
    useFactory: (
      hooks: ReplayStartHooksPort,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
    ) => new PlannedStartHooks(hooks, replays, candidates),
  },
  {
    provide: ReplayRunStartGate,
    inject: [RUN_START_GATES, PlannedStartHooks],
    useFactory: (gates: RunStartGatesPort, hooks: PlannedStartHooks) => {
      const gate = new ReplayRunStartGate(hooks);

      gates.register(gate);

      return gate;
    },
  },
  {
    provide: REPLAYS_LINES,
    inject: [LINES, LINE_RESOURCES, STATION_PLACEMENTS],
    useFactory: (
      lines: LinesPort,
      resources: LineResourcesPort,
      placements: StationPlacementsPort,
    ) => new Lines(lines, resources, placements),
  },
  {
    provide: STATION_HISTORY,
    inject: [WORK_STATION_HISTORY],
    useFactory: (history: WorkStationHistoryPort) =>
      new StationHistory(history),
  },
  {
    provide: ReplayRunDispatch,
    inject: [
      DrizzleReplayRunDecisionRepository,
      DrizzleReplayRepository,
      STATION_TRIALS,
      RUNS,
      CorrectedAtTheirAsk,
    ],
    useFactory: (
      decisions: DrizzleReplayRunDecisionRepository,
      replays: DrizzleReplayRepository,
      trials: StationTrialsPort,
      runs: RunsPort,
      askedRuns: CorrectedAtTheirAsk,
    ) => new ReplayRunDispatch(decisions, replays, trials, runs, askedRuns),
  },
  {
    provide: CorrectedAtTheirAsk,
    inject: [REPLAYS_TRIALABLE_RUNS, CORRECTED_RUNS],
    useFactory: (
      trialableRuns: ReplaysTrialableRunsPort,
      corrections: CorrectedRunsPort,
    ) => new CorrectedAtTheirAsk(trialableRuns, corrections),
  },
  {
    provide: SearchRunDispatch,
    inject: [RUNS, REPLAYS_LINES],
    useFactory: (runs: RunsPort, lines: ReplaysLinesPort) =>
      new SearchRunDispatch(runs, lines),
  },
  ...bindQueryHandler(ReadSearchViewQuery, ReadSearchViewHandler, [
    SearchRunDispatch,
    SearchVisibilities,
    REPLAYS_LINES,
    STATION_HISTORY,
  ]),
  { provide: HASH, useClass: Sha256Hash },
  DrizzleReplaySetRepository,
  DrizzleCandidateRepository,
  DrizzleReplayOutcomes,
  DrizzleReplayRepository,
  DrizzleSearchRepository,
  DrizzleReplayCheckRepository,
  DrizzleConfigPullRequestRepository,
  DrizzleStationSearchScheduleRepository,
  DrizzleLineSearchBudgetRepository,
  DrizzleSearchJudgeSpends,
  DrizzleReplayJudgeSpends,
  DrizzleJudgeBudgetWaits,
  DrizzleStationCalibrationRepository,
  DrizzleJudgeProposalRepository,
  DrizzleJudgeProposalSpends,
  {
    provide: SearchMonths,
    inject: [
      DrizzleSearchRepository,
      DrizzleSearchJudgeSpends,
      DrizzleCanaryRepository,
      LIVE_SPEND,
      DrizzleJudgeProposalRepository,
      DrizzleJudgeProposalSpends,
      DrizzleReplayJudgeSpends,
      DrizzleLineSearchBudgetRepository,
      DrizzleChangeJudgingRepository,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      judged: DrizzleSearchJudgeSpends,
      canaries: DrizzleCanaryRepository,
      liveSpend: LiveSpendPort,
      proposals: DrizzleJudgeProposalRepository,
      proposalSpends: DrizzleJudgeProposalSpends,
      replaySpends: DrizzleReplayJudgeSpends,
      budgets: DrizzleLineSearchBudgetRepository,
      judgings: DrizzleChangeJudgingRepository,
    ) =>
      new SearchMonths(
        searches,
        judged,
        canaries,
        liveSpend,
        proposals,
        proposalSpends,
        replaySpends,
        budgets,
        judgings,
      ),
  },
  {
    provide: JudgingPrices,
    inject: [DrizzleSearchJudgeSpends, DrizzleReplayJudgeSpends, CHANGE_JUDGE],
    useFactory: (
      searchSpends: DrizzleSearchJudgeSpends,
      replaySpends: DrizzleReplayJudgeSpends,
      changeJudge: ChangeJudgePort,
    ) => new JudgingPrices(searchSpends, replaySpends, changeJudge),
  },
  {
    provide: ReplayCalibrations,
    inject: [
      DrizzleStationCalibrationRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleSearchRepository,
      DrizzleReplaySetRepository,
      StationConfigs,
      LiveCandidates,
      LIVE_CONFIG_RUNS,
      UncorrectedRuns,
      RefreshReplaySets,
      JudgingPrices,
      ENV,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      DrizzleOwnWorkJudgmentRepository,
      STATION_THEMES,
      JUDGES,
      SearchMonths,
      DrizzleReplayJudgeSpends,
    ],
    useFactory: (
      calibrations: DrizzleStationCalibrationRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      searches: DrizzleSearchRepository,
      sets: DrizzleReplaySetRepository,
      configs: StationConfigs,
      live: LiveCandidates,
      liveRuns: LiveConfigRunsPort,
      uncorrected: UncorrectedRuns,
      refreshing: RefreshReplaySets,
      judging: JudgingPrices,
      env: Env,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      ownWork: DrizzleOwnWorkJudgmentRepository,
      themes: StationThemesPort,
      judges: JudgesPort,
      months: SearchMonths,
      spends: DrizzleReplayJudgeSpends,
    ) =>
      new ReplayCalibrations(
        calibrations,
        replays,
        candidates,
        searches,
        sets,
        configs,
        live,
        liveRuns,
        uncorrected,
        refreshing,
        judging,
        CalibrationStandard.of({
          minSuccess: env.SPOTLIGHT_REPLAY_CALIBRATION_MIN_SUCCESS,
          maxDiscordance: env.SPOTLIGHT_REPLAY_CALIBRATION_MAX_DISCORDANCE,
          maxSentBackSuccess:
            env.SPOTLIGHT_REPLAY_CALIBRATION_MAX_SENT_BACK_SUCCESS,
          refuses: env.SPOTLIGHT_REPLAY_CALIBRATION === 'refuse',
        }),
        ids,
        clock,
        transaction,
        ownWork,
        themes,
        judges,
        months,
        spends,
      ),
  },
  {
    provide: CONFIG_REPOSITORY,
    inject: [REPOSITORY_CONTENTS, PULL_REQUESTS],
    useFactory: (
      contents: RepositoryContentsPort,
      pullRequests: PullRequestPort,
    ) => new ConfigRepository(contents, pullRequests),
  },
  {
    provide: DEPENDENCY_FACTS,
    inject: [SECRET_USES, TEAM_CONFIGURATION],
    useFactory: (uses: SecretUsesPort, configuration: TeamConfigurationPort) =>
      new DependencyFactsReader(uses, configuration),
  },
  {
    provide: TRIAL_PLANNED_MEMORIES,
    inject: [DrizzleReplayRepository, DrizzleCandidateRepository],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
    ) => new PlannedRunMemories(replays, candidates),
  },
  {
    provide: PLANNED_HOOKS,
    inject: [TEAM_CONFIGURATION],
    useFactory: (configuration: TeamConfigurationPort) =>
      new PlannedHooksReader(configuration),
  },
  {
    provide: STATION_SOURCE_EDITOR,
    inject: [STATION_SOURCE_EDITS],
    useFactory: (edits: StationSourceEditsPort) =>
      new ConfigurationStationSourceEditor(edits),
  },
  {
    provide: SEARCH_NOTICES,
    inject: [NOTICES],
    useFactory: (notices: NoticesPort) => new SearchNotices(notices),
  },
  {
    provide: REPLAYS_TRIALABLE_RUNS,
    inject: [TRIALABLE_RUNS],
    useFactory: (runs: TrialableRunsPort) => new TrialableRuns(runs),
  },
  {
    provide: JUDGES,
    inject: [TEAM_JUDGE_READINGS, DrizzleJudgeRefusals, CLOCK],
    useFactory: (
      readings: TeamJudgeReadingsPort,
      refusals: DrizzleJudgeRefusals,
      clock: ClockPort,
    ) => new Judges(readings, refusals, clock),
  },
  {
    provide: REPLAYS_STATION_CONFIG_CANDIDATES,
    inject: [STATION_CONFIG_CANDIDATES, HASH, REPLAYS_LINES, JUDGES],
    useFactory: (
      candidates: StationConfigCandidatesPort,
      hash: HashPort,
      lines: ReplaysLinesPort,
      judges: JudgesPort,
    ) => new StationConfigCandidates(candidates, hash, lines, judges),
  },
  {
    provide: REPLAYS_STARTING_POINT_HOLDS,
    inject: [STARTING_POINT_HOLDS],
    useFactory: (holds: StartingPointHoldsPort) =>
      new StartingPointHolds(holds),
  },
  {
    provide: StationConfigs,
    inject: [REPLAYS_STATION_CONFIG_CANDIDATES, REPLAYS_LINES],
    useFactory: (
      candidates: ReplaysStationConfigCandidatesPort,
      lines: ReplaysLinesPort,
    ) => new StationConfigs(candidates, lines),
  },
  {
    provide: CHANGE_REVIEW,
    inject: [RUN_CHANGE_CHECKS, TRIAL_RECHECKS, HELD_RUN_STACKS],
    useFactory: (
      checks: RunChangeChecksPort,
      rechecks: TrialRechecksPort,
      held: HeldRunStacksPort,
    ) => new ChangeReview(checks, rechecks, held),
  },
  {
    provide: LIVE_CONFIG_RUNS,
    inject: [STATION_CONFIG_RUNS],
    useFactory: (runs: StationConfigRunsPort) => new LiveConfigRuns(runs),
  },
  {
    provide: LIVE_SPEND,
    inject: [LINE_RUN_SPEND],
    useFactory: (runs: LineRunSpendPort) => new LiveSpend(runs),
  },
  {
    provide: INSIGHTS,
    inject: [RUN_ACCEPTANCE],
    useFactory: (acceptance: RunAcceptancePort) => new Insights(acceptance),
  },
  {
    provide: JUDGED_RUNS,
    inject: [RUN_EVIDENCE],
    useFactory: (evidence: RunEvidencePort) => new JudgedRuns(evidence),
  },
  {
    provide: CHANGE_JUDGE_SESSIONS,
    inject: [ASSIST_SESSIONS],
    useFactory: (sessions: AssistSessionsPort & AssistWithdrawalsPort) =>
      new AssistChangeJudge(sessions),
  },
  {
    provide: JUDGING_WAITS,
    inject: [ASSIST_SESSION_WAITS],
    useFactory: (sessions: AssistSessionWaitsPort) =>
      new AssistJudgingWaits(sessions),
  },
  {
    provide: SIDE_BY_SIDE_JUDGE_SESSIONS,
    inject: [ASSIST_SESSIONS],
    useFactory: (sessions: AssistSessionsPort & AssistWithdrawalsPort) =>
      new AssistSideBySideJudge(sessions),
  },
  {
    provide: PULLED_CHANGES,
    inject: [PULL_REQUEST_CHANGES],
    useFactory: (changes: PullRequestChangesPort) => new PulledChanges(changes),
  },
  {
    provide: UncorrectedRuns,
    inject: [INSIGHTS, CORRECTED_RUNS],
    useFactory: (insights: InsightsPort, corrections: CorrectedRunsPort) =>
      new UncorrectedRuns(insights, corrections),
  },
  {
    provide: AcceptedChanges,
    inject: [JUDGED_RUNS, PULLED_CHANGES, INSIGHTS, CLOCK],
    useFactory: (
      runs: JudgedRunsPort,
      pulled: PulledChangesPort,
      insights: InsightsPort,
      clock: ClockPort,
    ) => new AcceptedChanges(runs, pulled, insights, clock),
  },
  {
    provide: CHANGE_JUDGE,
    inject: [JUDGED_RUNS, AcceptedChanges, CHANGE_JUDGE_SESSIONS],
    useFactory: (
      runs: JudgedRunsPort,
      accepted: AcceptedChanges,
      sessions: ChangeJudgeSessionsPort,
    ) => new ChangeJudge(runs, accepted, sessions),
  },
  {
    provide: PAIR_JUDGE,
    inject: [JUDGED_RUNS, AcceptedChanges, SIDE_BY_SIDE_JUDGE_SESSIONS],
    useFactory: (
      runs: JudgedRunsPort,
      accepted: AcceptedChanges,
      sessions: SideBySideJudgeSessionsPort,
    ) => new PairJudge(runs, accepted, sessions),
  },
  {
    provide: RecordJudgeSpend,
    inject: [
      CHANGE_JUDGE,
      PAIR_JUDGE,
      DrizzleReplayRepository,
      DrizzleSearchJudgeSpends,
      CLOCK,
      DrizzleJudgeProposalRepository,
      DrizzleJudgeProposalSpends,
      DrizzleReplayJudgeSpends,
      DrizzleOwnWorkJudgmentRepository,
    ],
    useFactory: (
      changeJudge: ChangeJudgePort,
      pairJudge: PairJudgePort,
      replays: DrizzleReplayRepository,
      spends: DrizzleSearchJudgeSpends,
      clock: ClockPort,
      proposals: DrizzleJudgeProposalRepository,
      proposalSpends: DrizzleJudgeProposalSpends,
      replaySpends: DrizzleReplayJudgeSpends,
      ownWork: DrizzleOwnWorkJudgmentRepository,
    ) =>
      new RecordJudgeSpend(
        changeJudge,
        pairJudge,
        replays,
        spends,
        clock,
        proposals,
        proposalSpends,
        replaySpends,
        ownWork,
      ),
  },
  {
    provide: JudgedCeilings,
    inject: [
      CHANGE_JUDGE,
      PAIR_JUDGE,
      DrizzleReplayRepository,
      DrizzleSearchRepository,
      DrizzleReplayJudgeSpends,
      CLOCK,
      TRANSACTION,
      DrizzleOwnWorkJudgmentRepository,
    ],
    useFactory: (
      changeJudge: ChangeJudgePort,
      pairJudge: PairJudgePort,
      replays: DrizzleReplayRepository,
      searches: DrizzleSearchRepository,
      replaySpends: DrizzleReplayJudgeSpends,
      clock: ClockPort,
      transaction: TransactionPort,
      ownWork: DrizzleOwnWorkJudgmentRepository,
    ) =>
      new JudgedCeilings(
        changeJudge,
        pairJudge,
        replays,
        searches,
        replaySpends,
        clock,
        transaction,
        ownWork,
      ),
  },
  DrizzleChangeJudgingRepository,
  DrizzleJudgeRefusals,
  DrizzleOwnWorkJudgmentRepository,
  {
    provide: JudgeOwnWork,
    inject: [
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleReplaySetRepository,
      UncorrectedRuns,
      DrizzleOwnWorkJudgmentRepository,
      DrizzleChangeJudgingRepository,
      CHANGE_REVIEW,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      sets: DrizzleReplaySetRepository,
      uncorrected: UncorrectedRuns,
      judgments: DrizzleOwnWorkJudgmentRepository,
      judgings: DrizzleChangeJudgingRepository,
      changes: ChangeReviewPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new JudgeOwnWork(
        replays,
        candidates,
        sets,
        uncorrected,
        judgments,
        judgings,
        changes,
        transaction,
        clock,
        logger,
      ),
  },
  DrizzleSideBySideJudgingRepository,
  DrizzleReplayedCandidatesReader,
  {
    provide: REPLAYED_CANDIDATES_READER,
    useExisting: DrizzleReplayedCandidatesReader,
  },
  DrizzleStationConfigPullRequests,
  {
    provide: STATION_CONFIG_PULL_REQUESTS,
    useExisting: DrizzleStationConfigPullRequests,
  },
  {
    provide: JUDGE_CHANGES,
    inject: [DrizzleContext, ReplayCalibrations],
    useFactory: (context: DrizzleContext, calibrations: ReplayCalibrations) =>
      new DrizzleJudgeChanges(context, calibrations.standard),
  },
  {
    provide: RequestChangeJudging,
    inject: [DrizzleChangeJudgingRepository, TRANSACTION, CLOCK],
    useFactory: (
      judgings: DrizzleChangeJudgingRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RequestChangeJudging(judgings, transaction, clock),
  },
  {
    provide: RequestSideBySideJudging,
    inject: [DrizzleSideBySideJudgingRepository, TRANSACTION, CLOCK],
    useFactory: (
      judgings: DrizzleSideBySideJudgingRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RequestSideBySideJudging(judgings, transaction, clock),
  },
  {
    provide: JudgingsNeeded,
    inject: [DrizzleReplayRepository, DrizzleSearchRepository],
    useFactory: (
      replays: DrizzleReplayRepository,
      searches: DrizzleSearchRepository,
    ) => new JudgingsNeeded(replays, searches),
  },
  {
    provide: WakeUnneededJudgings,
    inject: [
      DrizzleReplayRepository,
      DrizzleSearchRepository,
      DrizzleChangeJudgingRepository,
      DrizzleSideBySideJudgingRepository,
      JudgingsNeeded,
      CLOCK,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      searches: DrizzleSearchRepository,
      judgings: DrizzleChangeJudgingRepository,
      comparisons: DrizzleSideBySideJudgingRepository,
      needs: JudgingsNeeded,
      clock: ClockPort,
    ) =>
      new WakeUnneededJudgings(
        replays,
        searches,
        judgings,
        comparisons,
        needs,
        clock,
      ),
  },
  {
    provide: WorkChangeJudgings,
    inject: [
      DrizzleChangeJudgingRepository,
      CHANGE_JUDGE,
      JudgedCeilings,
      JudgingsNeeded,
      JUDGES,
      DrizzleJudgeRefusals,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      judgings: DrizzleChangeJudgingRepository,
      judge: ChangeJudgePort,
      ceilings: JudgedCeilings,
      needs: JudgingsNeeded,
      judges: JudgesPort,
      refusals: DrizzleJudgeRefusals,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new WorkChangeJudgings(
        judgings,
        judge,
        ceilings,
        needs,
        judges,
        refusals,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: WorkSideBySideJudgings,
    inject: [
      DrizzleSideBySideJudgingRepository,
      PAIR_JUDGE,
      JudgingsNeeded,
      JUDGES,
      DrizzleJudgeRefusals,
      CLOCK,
      TRANSACTION,
      LOGGER,
      ERROR_REPORTS,
      TELEMETRY,
    ],
    useFactory: (
      judgings: DrizzleSideBySideJudgingRepository,
      judge: PairJudgePort,
      needs: JudgingsNeeded,
      judges: JudgesPort,
      refusals: DrizzleJudgeRefusals,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      reports: ErrorReportsPort,
      telemetry: TelemetryPort,
    ) =>
      new WorkSideBySideJudgings(
        judgings,
        judge,
        needs,
        judges,
        refusals,
        clock,
        transaction,
        logger,
        reports,
        telemetry,
      ),
  },
  {
    provide: DeleteLineSearchBudgets,
    inject: [DrizzleLineSearchBudgetRepository, TRANSACTION],
    useFactory: (
      budgets: DrizzleLineSearchBudgetRepository,
      transaction: TransactionPort,
    ) => new DeleteLineSearchBudgets(budgets, transaction),
  },
  {
    provide: DeleteReplayRunDecisions,
    inject: [DrizzleReplayRunDecisionRepository, TRANSACTION],
    useFactory: (
      decisions: DrizzleReplayRunDecisionRepository,
      transaction: TransactionPort,
    ) => new DeleteReplayRunDecisions(decisions, transaction),
  },
  {
    provide: PurgeOrphanedReplayRunDecisions,
    inject: [DeleteReplayRunDecisions, CLOCK],
    useFactory: (deleting: DeleteReplayRunDecisions, clock: ClockPort) =>
      new PurgeOrphanedReplayRunDecisions(deleting, clock),
  },
  {
    provide: SizeSeedCalibrations,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      DrizzleReplaySetRepository,
      UncorrectedRuns,
      ReplayCalibrations,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      sets: DrizzleReplaySetRepository,
      uncorrected: UncorrectedRuns,
      calibrations: ReplayCalibrations,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new SizeSeedCalibrations(
        searches,
        replays,
        sets,
        uncorrected,
        calibrations.standard,
        transaction,
        clock,
      ),
  },
  {
    provide: StartSearchReplays,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleReplaySetRepository,
      UncorrectedRuns,
      CLOCK,
      TRANSACTION,
      JUDGES,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      sets: DrizzleReplaySetRepository,
      uncorrected: UncorrectedRuns,
      clock: ClockPort,
      transaction: TransactionPort,
      judges: JudgesPort,
    ) =>
      new StartSearchReplays(
        searches,
        replays,
        candidates,
        sets,
        uncorrected,
        clock,
        transaction,
        judges,
      ),
  },
  {
    provide: StartCheckReplays,
    inject: [
      DrizzleReplayCheckRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleReplaySetRepository,
      LiveCandidates,
      ReplayCalibrations,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      JUDGES,
    ],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      sets: DrizzleReplaySetRepository,
      snapshots: LiveCandidates,
      prices: ReplayCalibrations,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      judges: JudgesPort,
    ) =>
      new StartCheckReplays(
        checks,
        replays,
        candidates,
        sets,
        snapshots,
        prices,
        ids,
        clock,
        transaction,
        judges,
      ),
  },
  {
    provide: StopFailedChecks,
    inject: [
      DrizzleReplayCheckRepository,
      DrizzleReplayRepository,
      CheckEvaluations,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      replays: DrizzleReplayRepository,
      evaluations: CheckEvaluations,
      clock: ClockPort,
      transaction: TransactionPort,
    ) => new StopFailedChecks(checks, replays, evaluations, clock, transaction),
  },
  {
    provide: StopMispricedCalibrations,
    inject: [DrizzleReplayRepository, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new StopMispricedCalibrations(replays, transaction, clock),
  },
  {
    provide: PULL_REQUEST_HEADS,
    inject: [PULL_REQUESTS, BRANCH_ACTIVITY, REPOSITORY_SETTINGS],
    useFactory: (
      pullRequests: PullRequestPort,
      branches: BranchActivityPort,
      settings: RepositorySettingsPort,
    ) => new PullRequestHeads(pullRequests, branches, settings),
  },
  {
    provide: AskedPushes,
    inject: [DrizzleReplayCheckRepository, PULL_REQUEST_HEADS, CLOCK, LOGGER],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      heads: PullRequestHeadsPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) => new AskedPushes(checks, heads, clock, logger),
  },
  {
    provide: StopSupersededChecks,
    inject: [
      DrizzleReplayCheckRepository,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      CheckEvaluations,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      evaluations: CheckEvaluations,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new StopSupersededChecks(
        checks,
        sets,
        replays,
        evaluations,
        clock,
        transaction,
      ),
  },
  {
    provide: DeleteChangeJudgings,
    inject: [DrizzleChangeJudgingRepository, TRANSACTION],
    useFactory: (
      judgings: DrizzleChangeJudgingRepository,
      transaction: TransactionPort,
    ) => new DeleteChangeJudgings(judgings, transaction),
  },
  {
    provide: DeleteSideBySideJudgings,
    inject: [DrizzleSideBySideJudgingRepository, TRANSACTION],
    useFactory: (
      judgings: DrizzleSideBySideJudgingRepository,
      transaction: TransactionPort,
    ) => new DeleteSideBySideJudgings(judgings, transaction),
  },
  {
    provide: PEOPLE,
    inject: [WORKSPACE_ACCESS, TEAM_DIRECTORY],
    useFactory: (access: WorkspaceAccessPort, teams: TeamDirectoryPort) =>
      new People(access, teams),
  },
  {
    provide: ReplaysAccess,
    inject: [
      PEOPLE,
      REPLAYS_LINES,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      DrizzleSearchRepository,
    ],
    useFactory: (
      people: PeoplePort,
      lines: ReplaysLinesPort,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      searches: DrizzleSearchRepository,
    ) => new ReplaysAccess(people, lines, sets, replays, searches),
  },
  {
    provide: SetHealths,
    inject: [
      StationConfigs,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
    ],
    useFactory: (
      configs: StationConfigs,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
    ) => new SetHealths(configs, replays, candidates),
  },
  {
    provide: SearchReplaysToReuse,
    inject: [DrizzleReplayRepository, DrizzleCandidateRepository],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
    ) => new SearchReplaysToReuse(replays, candidates),
  },
  {
    provide: CheckEvaluations,
    inject: [
      DrizzleReplayRepository,
      DrizzleReplaySetRepository,
      PATTERN_SIGNALS,
      LOGGER,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      sets: DrizzleReplaySetRepository,
      signals: PatternSignalsPort,
      logger: LoggerPort,
    ) => new CheckEvaluations(replays, sets, signals, logger),
  },
  ...bindCommandHandler(StartReplayCheckCommand, StartReplayCheckHandler, [
    ReplaysAccess,
    PEOPLE,
    StationConfigs,
    LiveCandidates,
    StartCheckReplays,
    StopSupersededChecks,
    AskedPushes,
    CheckEvaluations,
    SearchReplaysToReuse,
    DrizzleReplaySetRepository,
    DrizzleReplayCheckRepository,
    IDEMPOTENT_CREATES,
    IDEMPOTENT_LOOKUPS,
    HASH,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
    LOGGER,
    DEPENDENCY_FACTS,
    PLANNED_HOOKS,
    RefreshReplaySets,
    ReplayCalibrations,
    PATTERN_AIMS,
    JUDGES,
  ]),
  ...bindCommandHandler(StopReplayCheckCommand, StopReplayCheckHandler, [
    ReplaysAccess,
    DrizzleReplayCheckRepository,
    DrizzleReplayRepository,
    CheckEvaluations,
    CLOCK,
    TRANSACTION,
  ]),
  ...bindQueryHandler(ListRunningSearchesQuery, ListRunningSearchesHandler, [
    ReplaysAccess,
    DrizzleSearchRepository,
    DrizzleReplayRepository,
    RUNNER_SLOTS,
  ]),
  ...bindQueryHandler(
    ReadStationCalibrationQuery,
    ReadStationCalibrationHandler,
    [
      ReplaysAccess,
      ReplayCalibrations,
      JUDGES,
      SetHealths,
      DrizzleReplayRepository,
      DrizzleReplayJudgeSpends,
    ],
  ),
  ...bindQueryHandler(ReadCalibrationPlanQuery, ReadCalibrationPlanHandler, [
    ReplaysAccess,
    ReplayCalibrations,
    DrizzleConfigPullRequestRepository,
    JUDGES,
  ]),
  ...bindQueryHandler(
    ReadStationSearchabilityQuery,
    ReadStationSearchabilityHandler,
    [
      ReplaysAccess,
      DrizzleReplaySetRepository,
      StationConfigs,
      ReplayCalibrations,
      CheckSearchReadiness,
      REPLAYS_TRIALABLE_RUNS,
      DrizzleStationSearchScheduleRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleJudgeBudgetWaits,
      JudgeProposals,
      CLOCK,
      JUDGES,
    ],
  ),
  ...bindQueryHandler(ReadReplaySetQuery, ReadReplaySetHandler, [
    ReplaysAccess,
    ReplaySetViews,
  ]),
  ...bindCommandHandler(DropReplaySetEntryCommand, DropReplaySetEntryHandler, [
    ReplaysAccess,
    RefreshReplaySets,
    ReplaySetViews,
  ]),
  ...bindCommandHandler(
    ProposeCeilingRaiseCommand,
    ProposeCeilingRaiseHandler,
    [
      ReplaysAccess,
      ReplayCalibrations,
      StationConfigs,
      DrizzleStationSearchScheduleRepository,
      DrizzleConfigPullRequestRepository,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    StartStationCalibrationCommand,
    StartStationCalibrationHandler,
    [ReplaysAccess, ReplayCalibrations],
  ),
  ...bindCommandHandler(
    StopStationCalibrationCommand,
    StopStationCalibrationHandler,
    [
      ReplaysAccess,
      DrizzleReplayRepository,
      DrizzleSearchRepository,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(StopSearchCommand, StopSearchHandler, [
    ReplaysAccess,
    DrizzleSearchRepository,
    CLOCK,
    TRANSACTION,
  ]),
  ...bindCommandHandler(
    OpenLeftCandidatePullRequestCommand,
    OpenLeftCandidatePullRequestHandler,
    [
      ReplaysAccess,
      DrizzleSearchRepository,
      DrizzleConfigPullRequestRepository,
      SetHealths,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    SendHeldJudgeProposalCommand,
    SendHeldJudgeProposalHandler,
    [ReplaysAccess, JudgeProposals],
  ),
  ...bindCommandHandler(ProposeJudgeDraftCommand, ProposeJudgeDraftHandler, [
    ReplaysAccess,
    JudgeProposals,
  ]),
  ...bindQueryHandler(ReadReplayCheckQuery, ReadReplayCheckHandler, [
    ReplaysAccess,
    REPLAYS_TRIALABLE_RUNS,
    DrizzleReplayCheckRepository,
    CheckEvaluations,
  ]),
  {
    provide: CalibrationWaits,
    inject: [
      RUNS,
      JUDGING_WAITS,
      JUDGES,
      DrizzleChangeJudgingRepository,
      DrizzleOwnWorkJudgmentRepository,
      CLOCK,
    ],
    useFactory: (
      runs: RunsPort,
      judging: JudgingWaitsPort,
      judges: JudgesPort,
      judgings: DrizzleChangeJudgingRepository,
      ownWork: DrizzleOwnWorkJudgmentRepository,
      clock: ClockPort,
    ) => new CalibrationWaits(runs, judging, judges, judgings, ownWork, clock),
  },
  ...bindQueryHandler(
    ReadStationRunningReplaysQuery,
    ReadStationRunningReplaysHandler,
    [
      ReplaysAccess,
      DrizzleSearchRepository,
      DrizzleReplayCheckRepository,
      DrizzleReplaySetRepository,
      ReplayCalibrations,
      DrizzleReplayRepository,
      DrizzleSearchJudgeSpends,
      DrizzleReplayJudgeSpends,
      SEARCH_ASK_TITLES,
      CalibrationWaits,
      CLOCK,
    ],
  ),
  {
    provide: DeleteReplayChecks,
    inject: [DrizzleReplayCheckRepository, TRANSACTION],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      transaction: TransactionPort,
    ) => new DeleteReplayChecks(checks, transaction),
  },
  ...bindCommandHandler(
    ProposeSearchCandidateCommand,
    ProposeSearchCandidateHandler,
    [
      PEOPLE,
      REPLAYS_LINES,
      StationConfigs,
      SourceDrifts,
      SearchRunDispatch,
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleReplayRepository,
      LiveCandidates,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(RecordFailureCauseCommand, RecordFailureCauseHandler, [
    SearchRunDispatch,
    DrizzleSearchRepository,
    CLOCK,
    TRANSACTION,
  ]),
  {
    provide: JudgeProposals,
    inject: [
      DrizzleJudgeProposalRepository,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      ReplayCalibrations,
      UncorrectedRuns,
      StationConfigs,
      STATION_THEMES,
      SearchMonths,
      DrizzleConfigPullRequestRepository,
      DrizzleSearchRepository,
      DrizzleChangeJudgingRepository,
      REPLAYS_LINES,
      SEARCH_NOTICES,
      HASH,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
      SetHealths,
      ENV,
      DrizzleOwnWorkJudgmentRepository,
      DrizzleJudgeBudgetWaits,
      RequestChangeJudging,
    ],
    useFactory: (
      proposals: DrizzleJudgeProposalRepository,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      calibrations: ReplayCalibrations,
      uncorrected: UncorrectedRuns,
      configs: StationConfigs,
      themes: StationThemesPort,
      months: SearchMonths,
      pullRequests: DrizzleConfigPullRequestRepository,
      searches: DrizzleSearchRepository,
      judgings: DrizzleChangeJudgingRepository,
      lines: ReplaysLinesPort,
      notices: SearchNoticesPort,
      hash: HashPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      healths: SetHealths,
      env: Env,
      ownWork: DrizzleOwnWorkJudgmentRepository,
      waits: DrizzleJudgeBudgetWaits,
      requests: RequestChangeJudging,
    ) =>
      new JudgeProposals(
        proposals,
        sets,
        replays,
        calibrations,
        uncorrected,
        configs,
        themes,
        months,
        pullRequests,
        searches,
        judgings,
        lines,
        notices,
        hash,
        ids,
        clock,
        transaction,
        logger,
        healths,
        env.SPOTLIGHT_JUDGE_PROPOSALS === 'on',
        ownWork,
        waits,
        requests,
      ),
  },
  {
    provide: StopReplaysOfChangedJudge,
    inject: [
      DrizzleReplayRepository,
      DrizzleSearchRepository,
      JUDGES,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      searches: DrizzleSearchRepository,
      judges: JudgesPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new StopReplaysOfChangedJudge(
        replays,
        searches,
        judges,
        transaction,
        clock,
      ),
  },
  {
    provide: ReleaseHeldJudgings,
    inject: [
      DrizzleChangeJudgingRepository,
      DrizzleSideBySideJudgingRepository,
      DrizzleJudgeRefusals,
      CLOCK,
    ],
    useFactory: (
      changes: DrizzleChangeJudgingRepository,
      pairs: DrizzleSideBySideJudgingRepository,
      refusals: DrizzleJudgeRefusals,
      clock: ClockPort,
    ) => new ReleaseHeldJudgings(changes, pairs, refusals, clock),
  },
  {
    provide: ResumePausedCalibrations,
    inject: [
      DrizzleReplayRepository,
      DrizzleReplaySetRepository,
      ReplayCalibrations,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      sets: DrizzleReplaySetRepository,
      calibrations: ReplayCalibrations,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new ResumePausedCalibrations(
        replays,
        sets,
        calibrations,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: JudgeBudgetWakes,
    inject: [
      DrizzleJudgeBudgetWaits,
      DrizzleReplaySetRepository,
      JudgeProposals,
    ],
    useFactory: (
      waits: DrizzleJudgeBudgetWaits,
      sets: DrizzleReplaySetRepository,
      judges: JudgeProposals,
    ) => new JudgeBudgetWakes(waits, sets, judges),
  },
  {
    provide: OpenConfigPullRequests,
    inject: [
      DrizzleConfigPullRequestRepository,
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleReplayRepository,
      REPLAYS_LINES,
      REPLAYS_TRIALABLE_RUNS,
      PEOPLE,
      CONFIG_REPOSITORY,
      STATION_SOURCE_EDITOR,
      TRANSACTION,
      CLOCK,
      LOGGER,
      SetHealths,
      DrizzleReplaySetRepository,
      SearchFindings,
      StartCanary,
      ReplayCalibrations,
      DrizzleJudgeProposalRepository,
      DrizzleJudgeProposalSpends,
      StationConfigs,
      FollowConfigPullRequests,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      replays: DrizzleReplayRepository,
      lines: ReplaysLinesPort,
      trialableRuns: ReplaysTrialableRunsPort,
      people: PeoplePort,
      configs: ConfigRepositoryPort,
      editor: StationSourceEditorPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
      healths: SetHealths,
      sets: DrizzleReplaySetRepository,
      findings: SearchFindings,
      canaries: StartCanary,
      calibrations: ReplayCalibrations,
      proposals: DrizzleJudgeProposalRepository,
      proposalSpends: DrizzleJudgeProposalSpends,
      stationConfigs: StationConfigs,
      following: FollowConfigPullRequests,
    ) =>
      new OpenConfigPullRequests(
        pullRequests,
        searches,
        candidates,
        replays,
        lines,
        trialableRuns,
        people,
        configs,
        editor,
        transaction,
        clock,
        logger,
        healths,
        sets,
        findings,
        canaries,
        calibrations,
        proposals,
        proposalSpends,
        stationConfigs,
        following,
      ),
  },
  {
    provide: CloseStaleConfigPullRequests,
    inject: [
      DrizzleConfigPullRequestRepository,
      CONFIG_REPOSITORY,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      configs: ConfigRepositoryPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new CloseStaleConfigPullRequests(
        pullRequests,
        configs,
        transaction,
        clock,
        logger,
      ),
  },
  {
    provide: ReconcileConfigPullRequests,
    inject: [
      DrizzleConfigPullRequestRepository,
      CONFIG_REPOSITORY,
      TRANSACTION,
      CLOCK,
      LOGGER,
      StartProposedCanaries,
      FollowConfigPullRequests,
      ENTRIES_APART,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      configs: ConfigRepositoryPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
      proposed: StartProposedCanaries,
      follow: FollowConfigPullRequests,
      apart: EntriesApartOf,
    ) =>
      new ReconcileConfigPullRequests(
        pullRequests,
        configs,
        transaction,
        clock,
        logger,
        proposed,
        follow,
        apart,
      ),
  },
  {
    provide: FollowConfigPullRequests,
    inject: [
      DrizzleConfigPullRequestRepository,
      StationConfigs,
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      configs: StationConfigs,
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new FollowConfigPullRequests(
        pullRequests,
        configs,
        searches,
        candidates,
        transaction,
        clock,
      ),
  },
  {
    provide: DeleteConfigPullRequests,
    inject: [DrizzleConfigPullRequestRepository, TRANSACTION],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      transaction: TransactionPort,
    ) => new DeleteConfigPullRequests(pullRequests, transaction),
  },
  ...bindQueryHandler(
    ReadReplayedCandidatesQuery,
    ReadReplayedCandidatesHandler,
    [
      ReplaysAccess,
      REPLAYED_CANDIDATES_READER,
      REPLAYS_TRIALABLE_RUNS,
      CLOCK,
      SetHealths,
    ],
  ),
  {
    provide: DispatchReplayRuns,
    inject: [
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleSearchRepository,
      ReplayRunDispatch,
      RUNNER_SLOTS,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      searches: DrizzleSearchRepository,
      replayRuns: ReplayRunDispatch,
      runnerSlots: RunnerSlotsPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new DispatchReplayRuns(
        replays,
        candidates,
        searches,
        replayRuns,
        runnerSlots,
        ids,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: SignalledReplays,
    inject: [PATTERN_SIGNALS, LOGGER],
    useFactory: (signals: PatternSignalsPort, logger: LoggerPort) =>
      new SignalledReplays(signals, logger),
  },
  {
    provide: RecordSearchProgress,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      SetHealths,
      ReplayCalibrations,
      SignalledReplays,
      SearchThresholds,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      healths: SetHealths,
      calibrations: ReplayCalibrations,
      signalled: SignalledReplays,
      thresholds: SearchThresholds,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new RecordSearchProgress(
        searches,
        replays,
        healths,
        calibrations,
        signalled,
        thresholds,
        ids,
        clock,
        transaction,
      ),
  },
  {
    provide: DispatchSearchIteration,
    inject: [
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleReplayRepository,
      SetHealths,
      REPLAYS_LINES,
      SearchRunDispatch,
      SEARCH_LESSONS,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      replays: DrizzleReplayRepository,
      healths: SetHealths,
      lines: ReplaysLinesPort,
      searchRuns: SearchRunDispatch,
      lessons: SearchLessonsPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new DispatchSearchIteration(
        searches,
        candidates,
        replays,
        healths,
        lines,
        searchRuns,
        lessons,
        ids,
        clock,
        transaction,
      ),
  },
  {
    provide: HoldOutSearch,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      SetHealths,
      DrizzleCandidateRepository,
      SignalledReplays,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      healths: SetHealths,
      candidates: DrizzleCandidateRepository,
      signalled: SignalledReplays,
    ) =>
      new HoldOutSearch(
        searches,
        replays,
        ids,
        clock,
        transaction,
        healths,
        candidates,
        signalled,
      ),
  },
  {
    provide: CancelSearch,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      SearchRunDispatch,
      CancelReplayRuns,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      searchRuns: SearchRunDispatch,
      replayRuns: CancelReplayRuns,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new CancelSearch(
        searches,
        replays,
        searchRuns,
        replayRuns,
        clock,
        transaction,
      ),
  },
  {
    provide: DeleteSearches,
    inject: [DrizzleSearchRepository, SearchRunDispatch, CLOCK, TRANSACTION],
    useFactory: (
      searches: DrizzleSearchRepository,
      searchRuns: SearchRunDispatch,
      clock: ClockPort,
      transaction: TransactionPort,
    ) => new DeleteSearches(searches, searchRuns, clock, transaction),
  },
  {
    provide: AdvanceSearches,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      SearchRunDispatch,
      DispatchSearchIteration,
      HoldOutSearch,
      RecordSearchProgress,
      StartSearchReplays,
      CancelSearch,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      searchRuns: SearchRunDispatch,
      dispatching: DispatchSearchIteration,
      holdingOut: HoldOutSearch,
      recording: RecordSearchProgress,
      starting: StartSearchReplays,
      cancellingSearches: CancelSearch,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new AdvanceSearches(
        searches,
        replays,
        searchRuns,
        dispatching,
        holdingOut,
        recording,
        starting,
        cancellingSearches,
        clock,
        logger,
      ),
  },
  {
    provide: EnsureCheckBaselines,
    inject: [
      DrizzleReplayCheckRepository,
      CheckEvaluations,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      StationConfigs,
      LiveCandidates,
      ReplayCalibrations,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
      JUDGES,
    ],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      evaluations: CheckEvaluations,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      configs: StationConfigs,
      snapshots: LiveCandidates,
      prices: ReplayCalibrations,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      judges: JudgesPort,
    ) =>
      new EnsureCheckBaselines(
        checks,
        evaluations,
        sets,
        replays,
        configs,
        snapshots,
        prices,
        ids,
        clock,
        transaction,
        logger,
        judges,
      ),
  },
  {
    provide: SetUsage,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      DrizzleReplayCheckRepository,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      checks: DrizzleReplayCheckRepository,
    ) => new SetUsage(searches, replays, checks),
  },
  {
    provide: RefreshReplaySets,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleSearchRepository,
      SetUsage,
      REPLAYS_TRIALABLE_RUNS,
      INSIGHTS,
      AcceptedChanges,
      UncorrectedRuns,
      CorrectedAtTheirAsk,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      searches: DrizzleSearchRepository,
      usage: SetUsage,
      trialableRuns: ReplaysTrialableRunsPort,
      insights: InsightsPort,
      accepted: AcceptedChanges,
      uncorrected: UncorrectedRuns,
      askedRuns: CorrectedAtTheirAsk,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new RefreshReplaySets(
        sets,
        searches,
        usage,
        trialableRuns,
        insights,
        accepted,
        uncorrected,
        askedRuns,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: ReplaySetViews,
    inject: [REPLAYS_TRIALABLE_RUNS],
    useFactory: (trialableRuns: ReplaysTrialableRunsPort) =>
      new ReplaySetViews(trialableRuns),
  },
  {
    provide: CollectGateTasks,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      SignalledReplays,
      REPLAYS_TRIALABLE_RUNS,
      AcceptedChanges,
      INSIGHTS,
      PATTERN_SIGNALS,
      RefreshReplaySets,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      signalled: SignalledReplays,
      trialableRuns: ReplaysTrialableRunsPort,
      accepted: AcceptedChanges,
      insights: InsightsPort,
      signals: PatternSignalsPort,
      refreshing: RefreshReplaySets,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new CollectGateTasks(
        searches,
        sets,
        replays,
        signalled,
        trialableRuns,
        accepted,
        insights,
        signals,
        refreshing,
        ids,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: KeepReplaySets,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleStationSearchScheduleRepository,
      REPLAYS_LINES,
      PEOPLE,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      schedules: DrizzleStationSearchScheduleRepository,
      lines: ReplaysLinesPort,
      people: PeoplePort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new KeepReplaySets(sets, schedules, lines, people, ids, clock),
  },
  {
    provide: StartSearch,
    inject: [
      LiveCandidates,
      PendingSearchSteps,
      DrizzleReplaySetRepository,
      DrizzleSearchRepository,
      DrizzleStationSearchScheduleRepository,
      DrizzleLineSearchBudgetRepository,
      SearchMonths,
      HASH,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      JUDGES,
      SetUsage,
    ],
    useFactory: (
      snapshots: LiveCandidates,
      steps: PendingSearchSteps,
      sets: DrizzleReplaySetRepository,
      searches: DrizzleSearchRepository,
      schedules: DrizzleStationSearchScheduleRepository,
      budgets: DrizzleLineSearchBudgetRepository,
      months: SearchMonths,
      hash: HashPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      judges: JudgesPort,
      usage: SetUsage,
    ) =>
      new StartSearch(
        snapshots,
        steps,
        sets,
        searches,
        schedules,
        budgets,
        months,
        hash,
        ids,
        clock,
        transaction,
        judges,
        usage,
      ),
  },
  {
    provide: PendingSearchSteps,
    inject: [
      DrizzleStationSearchScheduleRepository,
      DrizzleSearchRepository,
      DrizzleLineSearchBudgetRepository,
      LiveCandidates,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      schedules: DrizzleStationSearchScheduleRepository,
      searches: DrizzleSearchRepository,
      budgets: DrizzleLineSearchBudgetRepository,
      snapshots: LiveCandidates,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new PendingSearchSteps(
        schedules,
        searches,
        budgets,
        snapshots,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: AutoSearches,
    inject: [
      DrizzleStationSearchScheduleRepository,
      DrizzleReplaySetRepository,
      DrizzleSearchRepository,
      DrizzleConfigPullRequestRepository,
      RefreshReplaySets,
      CheckSearchReadiness,
      StartSearch,
      StationConfigs,
      CLOCK,
      TRANSACTION,
      LOGGER,
      SourceDrifts,
    ],
    useFactory: (
      schedules: DrizzleStationSearchScheduleRepository,
      sets: DrizzleReplaySetRepository,
      searches: DrizzleSearchRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      refreshing: RefreshReplaySets,
      readiness: CheckSearchReadiness,
      starting: StartSearch,
      configs: StationConfigs,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      drifts: SourceDrifts,
    ) =>
      new AutoSearches(
        schedules,
        sets,
        searches,
        pullRequests,
        refreshing,
        readiness,
        starting,
        configs,
        clock,
        transaction,
        logger,
        drifts,
      ),
  },
  {
    provide: SourceDrifts,
    inject: [
      REPLAYS_LINES,
      StationConfigs,
      PEOPLE,
      CONFIG_REPOSITORY,
      STATION_SOURCE_EDITOR,
      DrizzleConfigPullRequestRepository,
      LOGGER,
    ],
    useFactory: (
      lines: ReplaysLinesPort,
      stations: StationConfigs,
      people: PeoplePort,
      configs: ConfigRepositoryPort,
      editor: StationSourceEditorPort,
      pullRequests: DrizzleConfigPullRequestRepository,
      logger: LoggerPort,
    ) =>
      new SourceDrifts(
        lines,
        stations,
        people,
        configs,
        editor,
        pullRequests,
        logger,
      ),
  },
  {
    provide: SEARCH_OUTCOMES,
    inject: [
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleCanaryRepository,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      canaries: DrizzleCanaryRepository,
    ) => new SearchOutcomes(searches, candidates, pullRequests, canaries),
  },
  {
    provide: CALIBRATION_REREADS,
    inject: [ReplayCalibrations],
    useFactory: (calibrations: ReplayCalibrations): CalibrationRereadsPort => ({
      sidesChanged: (stationId) =>
        calibrations.sidesChanged(StationId.of(stationId)),
    }),
  },
  {
    provide: CONFIG_REVERTS,
    inject: [
      DrizzleConfigPullRequestRepository,
      REPLAYS_LINES,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      pullRequests: DrizzleConfigPullRequestRepository,
      lines: ReplaysLinesPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) => new ConfigReverts(pullRequests, lines, ids, clock, transaction),
  },
  {
    provide: STATION_SEARCH_REQUESTS,
    inject: [
      StationChangeTests,
      DrizzleSearchRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleCanaryRepository,
      DrizzleCandidateRepository,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      tests: StationChangeTests,
      searches: DrizzleSearchRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      canaries: DrizzleCanaryRepository,
      candidates: DrizzleCandidateRepository,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new StationSearchRequests(
        tests,
        searches,
        pullRequests,
        canaries,
        candidates,
        clock,
        transaction,
      ),
  },
  {
    provide: TestStationChange,
    inject: [StationChangeTests, REPLAYS_LINES, PATTERN_AIMS],
    useFactory: (
      tests: StationChangeTests,
      lines: ReplaysLinesPort,
      aims: PatternAimsPort,
    ) => new TestStationChange(tests, lines, aims),
  },
  {
    provide: TestStationChangeExtension,
    inject: [CHAT_TOOL_EXTENSIONS, TestStationChange],
    useFactory: (
      extensions: ChatToolExtensionsPort,
      tests: TestStationChange,
    ) => {
      const extension = new TestStationChangeExtension(tests);

      extensions.register(extension);

      return extension;
    },
  },
  {
    provide: StationChangeTests,
    inject: [
      REPLAYS_LINES,
      StationConfigs,
      PEOPLE,
      DrizzleStationSearchScheduleRepository,
      DrizzleReplaySetRepository,
      DrizzleSearchRepository,
      DrizzleCandidateRepository,
      DrizzleConfigPullRequestRepository,
      RefreshReplaySets,
      CheckSearchReadiness,
      StartSearch,
      SearchMonths,
      LiveCandidates,
      PendingSearchSteps,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      SourceDrifts,
      CancelSearch,
      SetUsage,
      HARNESS_MODELS,
      LOGGER,
    ],
    useFactory: (
      lines: ReplaysLinesPort,
      configs: StationConfigs,
      people: PeoplePort,
      schedules: DrizzleStationSearchScheduleRepository,
      sets: DrizzleReplaySetRepository,
      searches: DrizzleSearchRepository,
      candidates: DrizzleCandidateRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      refreshing: RefreshReplaySets,
      readiness: CheckSearchReadiness,
      starting: StartSearch,
      months: SearchMonths,
      snapshots: LiveCandidates,
      steps: PendingSearchSteps,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      drifts: SourceDrifts,
      cancelling: CancelSearch,
      usage: SetUsage,
      models: HarnessModelsPort,
      logger: LoggerPort,
    ) =>
      new StationChangeTests(
        lines,
        configs,
        people,
        schedules,
        sets,
        searches,
        candidates,
        pullRequests,
        refreshing,
        readiness,
        starting,
        months,
        snapshots,
        steps,
        ids,
        clock,
        transaction,
        drifts,
        cancelling,
        usage,
        models,
        logger,
      ),
  },
  {
    provide: CheckSearchReadiness,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleSearchRepository,
      SetHealths,
      SearchRunDispatch,
      ReplayCalibrations,
      SearchMonths,
      HASH,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      searches: DrizzleSearchRepository,
      healths: SetHealths,
      searchRuns: SearchRunDispatch,
      calibrations: ReplayCalibrations,
      months: SearchMonths,
      hash: HashPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) =>
      new CheckSearchReadiness(
        sets,
        searches,
        healths,
        searchRuns,
        calibrations,
        months,
        hash,
        ids,
        clock,
      ),
  },
  {
    provide: SearchSchedules,
    inject: [
      DrizzleStationSearchScheduleRepository,
      DrizzleSearchRepository,
      StationConfigs,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      schedules: DrizzleStationSearchScheduleRepository,
      searches: DrizzleSearchRepository,
      configs: StationConfigs,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new SearchSchedules(
        schedules,
        searches,
        configs,
        transaction,
        clock,
        logger,
      ),
  },
  {
    provide: TurnOffSearches,
    inject: [DrizzleSearchRepository, StationConfigs, TRANSACTION, CLOCK],
    useFactory: (
      searches: DrizzleSearchRepository,
      configs: StationConfigs,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new TurnOffSearches(searches, configs, transaction, clock),
  },
  {
    provide: PickSearchCandidates,
    inject: [
      DrizzleSearchRepository,
      DrizzleReplayRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleCandidateRepository,
      DrizzleStationSearchScheduleRepository,
      SetHealths,
      SignalledReplays,
      REPLAYS_LINES,
      SearchThresholds,
      StationConfigs,
      JUDGES,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      replays: DrizzleReplayRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      candidates: DrizzleCandidateRepository,
      schedules: DrizzleStationSearchScheduleRepository,
      healths: SetHealths,
      signalled: SignalledReplays,
      lines: ReplaysLinesPort,
      thresholds: SearchThresholds,
      configs: StationConfigs,
      judges: JudgesPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new PickSearchCandidates(
        searches,
        replays,
        pullRequests,
        candidates,
        schedules,
        healths,
        signalled,
        lines,
        thresholds,
        configs,
        judges,
        ids,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: SearchThresholds,
    inject: [DrizzleReplaySetRepository, REPLAYS_LINES, ReplayCalibrations],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      lines: ReplaysLinesPort,
      calibrations: ReplayCalibrations,
    ) => new SearchThresholds(sets, lines, calibrations),
  },
  {
    provide: SearchFindings,
    inject: [REPLAYS_TRIALABLE_RUNS],
    useFactory: (trialableRuns: ReplaysTrialableRunsPort) =>
      new SearchFindings(trialableRuns),
  },
  {
    provide: NoticeSearchResults,
    inject: [
      DrizzleSearchRepository,
      DrizzleConfigPullRequestRepository,
      DrizzleCandidateRepository,
      DrizzleReplayRepository,
      SetHealths,
      SearchFindings,
      REPLAYS_LINES,
      SEARCH_NOTICES,
      ReplayCalibrations,
    ],
    useFactory: (
      searches: DrizzleSearchRepository,
      pullRequests: DrizzleConfigPullRequestRepository,
      candidates: DrizzleCandidateRepository,
      replays: DrizzleReplayRepository,
      healths: SetHealths,
      findings: SearchFindings,
      lines: ReplaysLinesPort,
      notices: SearchNoticesPort,
      calibrations: ReplayCalibrations,
    ) =>
      new NoticeSearchResults(
        searches,
        pullRequests,
        candidates,
        replays,
        healths,
        findings,
        lines,
        notices,
        calibrations,
      ),
  },
  {
    provide: PendingJobWorker,
    inject: [
      DispatchReplayRuns,
      AdvanceSearches,
      OpenConfigPullRequests,
      CloseStaleConfigPullRequests,
      ReconcileConfigPullRequests,
      EnsureCheckBaselines,
      RefreshReplaySets,
      AutoSearches,
      PendingSearchSteps,
      WorkChangeJudgings,
      WorkSideBySideJudgings,
      PurgeOrphanedReplayRunDecisions,
      ReadCanaries,
      CollectGateTasks,
      PickSearchCandidates,
      JudgeProposals,
      ResumePausedCalibrations,
      LOGGER,
    ],
    useFactory: (
      dispatching: DispatchReplayRuns,
      advancing: AdvanceSearches,
      opening: OpenConfigPullRequests,
      closing: CloseStaleConfigPullRequests,
      reconciling: ReconcileConfigPullRequests,
      baselines: EnsureCheckBaselines,
      refreshing: RefreshReplaySets,
      searching: AutoSearches,
      steps: PendingSearchSteps,
      changes: WorkChangeJudgings,
      pairs: WorkSideBySideJudgings,
      orphans: PurgeOrphanedReplayRunDecisions,
      canaries: ReadCanaries,
      gates: CollectGateTasks,
      picking: PickSearchCandidates,
      proposing: JudgeProposals,
      resuming: ResumePausedCalibrations,
      logger: LoggerPort,
    ) =>
      new PendingJobWorker(
        [
          dispatching,
          advancing,
          opening,
          closing,
          reconciling,
          baselines,
          refreshing,
          searching,
          steps,
          changes,
          pairs,
          orphans,
          canaries,
          gates,
          picking,
          proposing,
          resuming,
        ],
        logger,
      ),
  },
  {
    provide: RecordReplayRunEnding,
    inject: [
      DrizzleReplayRepository,
      DrizzleReplayRunDecisionRepository,
      CHANGE_REVIEW,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      decisions: DrizzleReplayRunDecisionRepository,
      changes: ChangeReviewPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new RecordReplayRunEnding(
        replays,
        decisions,
        changes,
        transaction,
        clock,
      ),
  },
  {
    provide: RecordReplayChangeReview,
    inject: [DrizzleReplayRepository, CHANGE_REVIEW, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      changes: ChangeReviewPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordReplayChangeReview(replays, changes, transaction, clock),
  },
  {
    provide: RequestReplayJudging,
    inject: [
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleReplaySetRepository,
      RequestChangeJudging,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      sets: DrizzleReplaySetRepository,
      judgings: RequestChangeJudging,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new RequestReplayJudging(
        replays,
        candidates,
        sets,
        judgings,
        transaction,
        clock,
      ),
  },
  {
    provide: PairReplayEntries,
    inject: [DrizzleReplayRepository, INSIGHTS, TRANSACTION],
    useFactory: (
      replays: DrizzleReplayRepository,
      insights: InsightsPort,
      transaction: TransactionPort,
    ) => new PairReplayEntries(replays, insights, transaction),
  },
  {
    provide: RequestReplaySideBySideJudging,
    inject: [
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleReplaySetRepository,
      RequestSideBySideJudging,
      RecordReplayPairVerdict,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      sets: DrizzleReplaySetRepository,
      judgings: RequestSideBySideJudging,
      paired: RecordReplayPairVerdict,
    ) =>
      new RequestReplaySideBySideJudging(
        replays,
        candidates,
        sets,
        judgings,
        paired,
      ),
  },
  {
    provide: RecordReplayPairVerdict,
    inject: [DrizzleReplayRepository, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordReplayPairVerdict(replays, transaction, clock),
  },
  {
    provide: RequestReplayRejudging,
    inject: [
      DrizzleReplayRepository,
      RequestChangeJudging,
      RecordReplayVerdict,
    ],
    useFactory: (
      replays: DrizzleReplayRepository,
      judgings: RequestChangeJudging,
      verdicts: RecordReplayVerdict,
    ) => new RequestReplayRejudging(replays, judgings, verdicts),
  },
  {
    provide: RequestReplayRecheck,
    inject: [CHANGE_REVIEW, RecordReplayChangeReview],
    useFactory: (
      changes: ChangeReviewPort,
      reviewing: RecordReplayChangeReview,
    ) => new RequestReplayRecheck(changes, reviewing),
  },
  {
    provide: RecordReplayVerdict,
    inject: [DrizzleReplayRepository, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordReplayVerdict(replays, transaction, clock),
  },
  {
    provide: RecordReplayRunUsage,
    inject: [DrizzleReplayRepository, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordReplayRunUsage(replays, transaction, clock),
  },
  {
    provide: RecordSkippedHooks,
    inject: [DrizzleReplayRepository, TRANSACTION, CLOCK],
    useFactory: (
      replays: DrizzleReplayRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RecordSkippedHooks(replays, transaction, clock),
  },
  {
    provide: HoldSetStartingPoints,
    inject: [DrizzleReplaySetRepository, REPLAYS_STARTING_POINT_HOLDS],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      holds: ReplaysStartingPointHoldsPort,
    ) => new HoldSetStartingPoints(sets, holds),
  },
  {
    provide: CancelReplayRuns,
    inject: [ReplayRunDispatch],
    useFactory: (replayRuns: ReplayRunDispatch) =>
      new CancelReplayRuns(replayRuns),
  },
  {
    provide: DeleteReplays,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleStationCalibrationRepository,
      TRANSACTION,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      calibrations: DrizzleStationCalibrationRepository,
      transaction: TransactionPort,
    ) =>
      new DeleteReplays(sets, replays, candidates, calibrations, transaction),
  },
  {
    provide: StartWantedBaseline,
    inject: [
      DrizzleReplayCheckRepository,
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      CLOCK,
      TRANSACTION,
      JUDGES,
    ],
    useFactory: (
      checks: DrizzleReplayCheckRepository,
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      clock: ClockPort,
      transaction: TransactionPort,
      judges: JudgesPort,
    ) =>
      new StartWantedBaseline(
        checks,
        sets,
        replays,
        candidates,
        clock,
        transaction,
        judges,
      ),
  },
  {
    provide: StartOracleReplay,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      DrizzleSearchRepository,
      StationConfigs,
      ReplayRunDispatch,
      INSIGHTS,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      JUDGES,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      searches: DrizzleSearchRepository,
      configs: StationConfigs,
      replayRuns: ReplayRunDispatch,
      insights: InsightsPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      judges: JudgesPort,
    ) =>
      new StartOracleReplay(
        sets,
        replays,
        candidates,
        searches,
        configs,
        replayRuns,
        insights,
        ids,
        clock,
        transaction,
        judges,
      ),
  },
  {
    provide: LiveCandidates,
    inject: [
      PEOPLE,
      StationConfigs,
      DrizzleCandidateRepository,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
    ],
    useFactory: (
      people: PeoplePort,
      configs: StationConfigs,
      candidates: DrizzleCandidateRepository,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) =>
      new LiveCandidates(
        people,
        configs,
        candidates,
        ids,
        clock,
        transaction,
        logger,
      ),
  },
  {
    provide: SetStations,
    inject: [DrizzleReplaySetRepository, REPLAYS_LINES, TRANSACTION, CLOCK],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      lines: ReplaysLinesPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new SetStations(sets, lines, transaction, clock),
  },
  {
    provide: RecordLineChange,
    inject: [
      DrizzleReplaySetRepository,
      DrizzleReplayRepository,
      DrizzleCandidateRepository,
      REPLAYS_LINES,
      StationConfigs,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      sets: DrizzleReplaySetRepository,
      replays: DrizzleReplayRepository,
      candidates: DrizzleCandidateRepository,
      lines: ReplaysLinesPort,
      configs: StationConfigs,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new RecordLineChange(
        sets,
        replays,
        candidates,
        lines,
        configs,
        transaction,
        clock,
      ),
  },
  {
    provide: REPLAYS_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      RecordReplayRunEnding,
      RecordReplayRunUsage,
      RecordSkippedHooks,
      RecordReplayChangeReview,
      RequestReplayJudging,
      RequestReplayRejudging,
      RequestReplayRecheck,
      RecordReplayVerdict,
      PairReplayEntries,
      RequestReplaySideBySideJudging,
      RecordReplayPairVerdict,
      HoldSetStartingPoints,
      KeepReplaySets,
      CancelReplayRuns,
      DeleteReplays,
      RecordLineChange,
      StartWantedBaseline,
      StartOracleReplay,
      RecordSearchProgress,
      ReplayCalibrations,
      DispatchSearchIteration,
      HoldOutSearch,
      CancelSearch,
      DeleteSearches,
      DeleteReplayChecks,
      DeleteConfigPullRequests,
      DeleteChangeJudgings,
      DeleteSideBySideJudgings,
      DeleteLineSearchBudgets,
      DeleteReplayRunDecisions,
      StartSearchReplays,
      SizeSeedCalibrations,
      StartCheckReplays,
      StopSupersededChecks,
      StopFailedChecks,
      StopMispricedCalibrations,
      NoticeSearchResults,
      PickSearchCandidates,
      SearchSchedules,
      TurnOffSearches,
      FollowConfigPullRequests,
      WorkChangeJudgings,
      WakeUnneededJudgings,
      WorkSideBySideJudgings,
      RecordJudgeSpend,
      JudgedCeilings,
      JudgeProposals,
      JudgeBudgetWakes,
      JudgeOwnWork,
      ReleaseHeldJudgings,
      StopReplaysOfChangedJudge,
      ResumePausedCalibrations,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      ending: RecordReplayRunEnding,
      recordingUsage: RecordReplayRunUsage,
      skippingHooks: RecordSkippedHooks,
      reviewing: RecordReplayChangeReview,
      requestingJudging: RequestReplayJudging,
      requestingRejudging: RequestReplayRejudging,
      requestingRecheck: RequestReplayRecheck,
      judging: RecordReplayVerdict,
      pairing: PairReplayEntries,
      requestingSideBySideJudging: RequestReplaySideBySideJudging,
      paired: RecordReplayPairVerdict,
      startingPointHolds: HoldSetStartingPoints,
      keeping: KeepReplaySets,
      cancellingRuns: CancelReplayRuns,
      deleting: DeleteReplays,
      lineChanges: RecordLineChange,
      baselines: StartWantedBaseline,
      oracles: StartOracleReplay,
      searching: RecordSearchProgress,
      calibrating: ReplayCalibrations,
      iterating: DispatchSearchIteration,
      holdingOut: HoldOutSearch,
      cancellingSearches: CancelSearch,
      deletingSearches: DeleteSearches,
      deletingChecks: DeleteReplayChecks,
      deletingPullRequests: DeleteConfigPullRequests,
      deletingChangeJudgings: DeleteChangeJudgings,
      deletingSideBySideJudgings: DeleteSideBySideJudgings,
      deletingBudgets: DeleteLineSearchBudgets,
      deletingRunDecisions: DeleteReplayRunDecisions,
      startingSearchReplays: StartSearchReplays,
      sizingSeeds: SizeSeedCalibrations,
      startingCheckReplays: StartCheckReplays,
      stoppingSupersededChecks: StopSupersededChecks,
      stoppingFailedChecks: StopFailedChecks,
      stoppingMispriced: StopMispricedCalibrations,
      noticingResults: NoticeSearchResults,
      picking: PickSearchCandidates,
      schedules: SearchSchedules,
      turningOff: TurnOffSearches,
      following: FollowConfigPullRequests,
      wakingChangeJudgings: WorkChangeJudgings,
      wakingUnneededJudgings: WakeUnneededJudgings,
      wakingSideBySideJudgings: WorkSideBySideJudgings,
      judgeSpend: RecordJudgeSpend,
      judgedCeilings: JudgedCeilings,
      proposingJudgeClaims: JudgeProposals,
      wakingJudgesOnMonth: JudgeBudgetWakes,
      judgingOwnWork: JudgeOwnWork,
      releasingHeldJudgings: ReleaseHeldJudgings,
      stoppingReplaysOfChangedJudge: StopReplaysOfChangedJudge,
      resumingPaused: ResumePausedCalibrations,
    ) => {
      types.register('replays', REPLAYS_PAYLOAD_TYPES);
      mappers.register(REPLAYS_EVENT_MAPPERS);
      subscribers.register(
        replaysSubscribers({
          ending,
          recordingUsage,
          skippingHooks,
          reviewing,
          requestingJudging,
          requestingRejudging,
          requestingRecheck,
          judging,
          pairing,
          requestingSideBySideJudging: requestingSideBySideJudging,
          paired,
          startingPointHolds,
          keeping,
          cancellingRuns,
          deleting,
          lineChanges,
          baselines,
          oracles,
          searching,
          calibrating,
          iterating,
          holdingOut,
          cancellingSearches,
          deletingSearches,
          deletingChecks,
          deletingPullRequests,
          deletingChangeJudgings,
          deletingSideBySideJudgings,
          deletingBudgets,
          deletingRunDecisions,
          startingSearchReplays,
          sizingSeeds,
          startingCheckReplays,
          stoppingSupersededChecks,
          stoppingFailedChecks,
          stoppingMispriced,
          noticingResults,
          picking,
          schedules,
          turningOff,
          following,
          wakingChangeJudgings,
          wakingUnneededJudgings,
          wakingSideBySideJudgings,
          judgeSpend,
          judgedCeilings,
          proposingJudgeClaims,
          wakingJudgesOnMonth,
          judgingOwnWork,
          releasingHeldJudgings,
          stoppingReplaysOfChangedJudge,
          resumingPaused,
        }),
      );
      return true;
    },
  },
];
