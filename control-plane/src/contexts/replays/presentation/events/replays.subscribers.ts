import type { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import type { CancelSearch } from '@replays/application/services/cancel-search.service';
import type { DeleteChangeJudgings } from '@replays/application/services/delete-change-judgings.service';
import type { DeleteConfigPullRequests } from '@replays/application/services/delete-config-pull-requests.service';
import type { DeleteLineSearchBudgets } from '@replays/application/services/delete-line-search-budgets.service';
import type { DeleteReplayChecks } from '@replays/application/services/delete-replay-checks.service';
import type { DeleteReplayRunDecisions } from '@replays/application/services/delete-replay-run-decisions.service';
import type { DeleteReplays } from '@replays/application/services/delete-replays.service';
import type { DeleteSearches } from '@replays/application/services/delete-searches.service';
import type { DeleteSideBySideJudgings } from '@replays/application/services/delete-side-by-side-judgings.service';
import type { DispatchSearchIteration } from '@replays/application/services/dispatch-search-iteration.service';
import type { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import type { HoldOutSearch } from '@replays/application/services/hold-out-search.service';
import type { HoldSetStartingPoints } from '@replays/application/services/hold-set-starting-points.service';
import type { JudgeBudgetWakes } from '@replays/application/services/judge-budget-wakes.service';
import type { JudgeOwnWork } from '@replays/application/services/judge-own-work.service';
import type { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import type { JudgedCeilings } from '@replays/application/services/judged-ceilings.service';
import type { KeepReplaySets } from '@replays/application/services/keep-replay-sets.service';
import type { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import type { PairReplayEntries } from '@replays/application/services/pair-replay-entries.service';
import type { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import type { RecordJudgeSpend } from '@replays/application/services/record-judge-spend.service';
import type { RecordLineChange } from '@replays/application/services/record-line-change.service';
import type { RecordReplayChangeReview } from '@replays/application/services/record-replay-change-review.service';
import type { RecordReplayPairVerdict } from '@replays/application/services/record-replay-pair-verdict.service';
import type { RecordReplayRunEnding } from '@replays/application/services/record-replay-run-ending.service';
import type { RecordReplayRunUsage } from '@replays/application/services/record-replay-run-usage.service';
import type { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import type { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import type { RecordSkippedHooks } from '@replays/application/services/record-skipped-hooks.service';
import type { ReleaseHeldJudgings } from '@replays/application/services/release-held-judgings.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { RequestReplayJudging } from '@replays/application/services/request-replay-judging.service';
import type { RequestReplayRecheck } from '@replays/application/services/request-replay-recheck.service';
import type { RequestReplayRejudging } from '@replays/application/services/request-replay-rejudging.service';
import type { RequestReplaySideBySideJudging } from '@replays/application/services/request-replay-side-by-side-judging.service';
import type { ResumePausedCalibrations } from '@replays/application/services/resume-paused-calibrations.service';
import type { SearchSchedules } from '@replays/application/services/search-schedules.service';
import type { SizeSeedCalibrations } from '@replays/application/services/size-seed-calibrations.service';
import type { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import type { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import type { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import type { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import type { StopFailedChecks } from '@replays/application/services/stop-failed-checks.service';
import type { StopMispricedCalibrations } from '@replays/application/services/stop-mispriced-calibrations.service';
import type { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import type { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import type { TurnOffSearches } from '@replays/application/services/turn-off-searches.service';
import type { WakeUnneededJudgings } from '@replays/application/services/wake-unneeded-judgings.service';
import type { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import type { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import type { ChangeJudged } from '@replays/domain/events/change-judged.event';
import type { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import type { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import type { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import type { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import type { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import type { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import type { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import type { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import type { OwnWorkJudged } from '@replays/domain/events/own-work-judged.event';
import type { OwnWorkRechecked } from '@replays/domain/events/own-work-rechecked.event';
import type { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import type { ReplayCeilingReached } from '@replays/domain/events/replay-ceiling-reached.event';
import type { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import type { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import type { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import type { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import type { ReplayResumed } from '@replays/domain/events/replay-resumed.event';
import type { ReplaySetCreated } from '@replays/domain/events/replay-set-created.event';
import type { ReplaySetDeleted } from '@replays/domain/events/replay-set-deleted.event';
import type { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import type { ReplaySetStationGone } from '@replays/domain/events/replay-set-station-gone.event';
import type { ReplaySideBySideJudgingRequested } from '@replays/domain/events/replay-side-by-side-judging-requested.event';
import type { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import type { ReplayStarted } from '@replays/domain/events/replay-started.event';
import type { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchDeleted } from '@replays/domain/events/search-deleted.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import type { SearchHoldingOutRequested } from '@replays/domain/events/search-holding-out-requested.event';
import type { SearchIterationRequested } from '@replays/domain/events/search-iteration-requested.event';
import type { SearchMonthNearlySpent } from '@replays/domain/events/search-month-nearly-spent.event';
import type { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import type { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import type { SideBySideJudged } from '@replays/domain/events/side-by-side-judged.event';
import type { SideBySideJudgingFailed } from '@replays/domain/events/side-by-side-judging-failed.event';
import type { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import {
  isProposalAttempt,
  OWN_WORK_ATTEMPT,
  proposalMarkOf,
} from '@replays/domain/value-objects/judging-attempt';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  type PublishedRequester,
  ReplaysRequester,
} from '@replays/domain/value-objects/replays-requester.vo';
import { runResultOf } from '@replays/presentation/events/run-result.translation';
import { settledSessionOf } from '@replays/presentation/events/session-settled.translation';
import {
  ASSIST_SESSION_SETTLED,
  type AssistSessionSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/assist-session-settled.integration-event';
import {
  ASSIST_SESSION_SPENT,
  type AssistSessionSpentIntegrationEvent,
} from '@shared-kernel/application/integration-events/assist-session-spent.integration-event';
import {
  CHANGE_CHECKED,
  type ChangeCheckedIntegrationEvent,
} from '@shared-kernel/application/integration-events/change-checked.integration-event';
import {
  CHANGE_STACK_READY,
  type ChangeStackReadyIntegrationEvent,
} from '@shared-kernel/application/integration-events/change-stack-ready.integration-event';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_REOPENED,
  type PullRequestReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-reopened.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import {
  RUN_ENDED,
  type RunEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  RUN_START_HOOKS_SKIPPED,
  type RunStartHooksSkippedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-start-hooks-skipped.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  STATION_ALERT_FIRED,
  type StationAlertFiredIntegrationEvent,
} from '@shared-kernel/application/integration-events/station-alert-fired.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  TEAM_JUDGE_CHANGED,
  type TeamJudgeChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-judge-changed.integration-event';
import {
  TRIAL_CHANGE_CHECKED,
  type TrialChangeCheckedIntegrationEvent,
} from '@shared-kernel/application/integration-events/trial-change-checked.integration-event';
import {
  TRIAL_CHANGE_RECHECKED,
  type TrialChangeRecheckedIntegrationEvent,
} from '@shared-kernel/application/integration-events/trial-change-rechecked.integration-event';
import {
  TRIAL_STACK_SETTLED,
  type TrialStackSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/trial-stack-settled.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ReplaysReactions {
  readonly ending: RecordReplayRunEnding;
  readonly recordingUsage: RecordReplayRunUsage;
  readonly skippingHooks: RecordSkippedHooks;
  readonly reviewing: RecordReplayChangeReview;
  readonly requestingJudging: RequestReplayJudging;
  readonly requestingRejudging: RequestReplayRejudging;
  readonly requestingRecheck: RequestReplayRecheck;
  readonly judging: RecordReplayVerdict;
  readonly pairing: PairReplayEntries;
  readonly requestingSideBySideJudging: RequestReplaySideBySideJudging;
  readonly paired: RecordReplayPairVerdict;
  readonly startingPointHolds: HoldSetStartingPoints;
  readonly keeping: KeepReplaySets;
  readonly cancellingRuns: CancelReplayRuns;
  readonly deleting: DeleteReplays;
  readonly lineChanges: RecordLineChange;
  readonly baselines: StartWantedBaseline;
  readonly oracles: StartOracleReplay;
  readonly searching: RecordSearchProgress;
  readonly calibrating: ReplayCalibrations;
  readonly iterating: DispatchSearchIteration;
  readonly holdingOut: HoldOutSearch;
  readonly cancellingSearches: CancelSearch;
  readonly deletingSearches: DeleteSearches;
  readonly deletingChecks: DeleteReplayChecks;
  readonly deletingPullRequests: DeleteConfigPullRequests;
  readonly deletingChangeJudgings: DeleteChangeJudgings;
  readonly deletingSideBySideJudgings: DeleteSideBySideJudgings;
  readonly deletingBudgets: DeleteLineSearchBudgets;
  readonly deletingRunDecisions: DeleteReplayRunDecisions;
  readonly startingSearchReplays: StartSearchReplays;
  readonly sizingSeeds: SizeSeedCalibrations;
  readonly startingCheckReplays: StartCheckReplays;
  readonly stoppingSupersededChecks: StopSupersededChecks;
  readonly stoppingFailedChecks: StopFailedChecks;
  readonly stoppingMispriced: StopMispricedCalibrations;
  readonly noticingResults: NoticeSearchResults;
  readonly picking: PickSearchCandidates;
  readonly schedules: SearchSchedules;
  readonly turningOff: TurnOffSearches;
  readonly following: FollowConfigPullRequests;
  readonly wakingChangeJudgings: WorkChangeJudgings;
  readonly wakingUnneededJudgings: WakeUnneededJudgings;
  readonly wakingSideBySideJudgings: WorkSideBySideJudgings;
  readonly judgeSpend: RecordJudgeSpend;
  readonly judgedCeilings: JudgedCeilings;
  readonly proposingJudgeClaims: JudgeProposals;
  readonly wakingJudgesOnMonth: JudgeBudgetWakes;
  readonly releasingHeldJudgings: ReleaseHeldJudgings;
  readonly stoppingReplaysOfChangedJudge: StopReplaysOfChangedJudge;
  readonly judgingOwnWork: JudgeOwnWork;
  readonly resumingPaused: ResumePausedCalibrations;
}

const requestedAReplay = (event: {
  readonly requester: PublishedRequester;
}): boolean => ReplaysRequester.decode(event.requester)?.isReplay ?? false;

const requestedASearch = (event: {
  readonly requester: PublishedRequester;
}): boolean =>
  Boolean(ReplaysRequester.decode(event.requester)?.searchIteration);

const UNKNOWN_SPEND = ModelSpent.of([], 1);

const spentOf = (event: RunUsageRecordedIntegrationEvent): ModelSpent =>
  event.usage.known
    ? ModelSpent.of(
        event.usage.spentCosts.map((each) =>
          Money.of(each.amount, each.currency),
        ),
        event.usage.unpricedCalls,
      )
    : UNKNOWN_SPEND;

export const replaysSubscribers = (
  reactions: ReplaysReactions,
): readonly DomainEventSubscriber[] => [
  subscribing<RunEndedIntegrationEvent>(
    'replays.record-replay-run-ended',
    [RUN_ENDED],
    async (event) => {
      if (!requestedAReplay(event)) {
        return;
      }

      await reactions.ending.ended({
        runId: event.runId,
        outcome: runResultOf(event.outcome),
        failure: event.failure,
        stopped: event.stopped,
        askedAPerson: event.askedAPerson,
        handsOver: event.handsOver,
        next: event.report?.next ?? null,
        endedAt: new Date(event.endedAt),
      });
    },
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'replays.record-replay-run-usage',
    [RUN_USAGE_RECORDED],
    async (event) => {
      if (!requestedAReplay(event)) {
        return;
      }

      const { usage } = event;

      await reactions.recordingUsage.usageRecorded({
        runId: event.runId,
        usage: usage.known
          ? {
              known: true,
              ms: usage.ms,
              steps: usage.steps,
              errors: usage.errors,
              changedLines: usage.changedLines,
              harnessCost: usage.harnessCost,
              harnessCurrency: usage.harnessCurrency,
              tokens: {
                input: usage.inputTokens,
                output: usage.outputTokens,
                cacheRead: usage.cacheReadTokens,
                cacheWrite: usage.cacheWriteTokens,
              },
              metered: usage.metered,
              spent: {
                costs: usage.spentCosts,
                unpricedCalls: usage.unpricedCalls,
              },
            }
          : { known: false },
      });
    },
  ),
  subscribing<RunStartHooksSkippedIntegrationEvent>(
    'replays.record-skipped-start-hooks',
    [RUN_START_HOOKS_SKIPPED],
    async (event) => {
      if (!requestedAReplay(event)) {
        return;
      }

      await reactions.skippingHooks.skipped(event);
    },
  ),
  subscribing<
    TrialStackSettledIntegrationEvent | TrialChangeCheckedIntegrationEvent
  >(
    'replays.record-replay-change-reviewed',
    [TRIAL_STACK_SETTLED, TRIAL_CHANGE_CHECKED],
    (event) => reactions.reviewing.reviewed(event.runId),
  ),
  subscribing<ReplayJudgingRequested>(
    'replays.request-replay-run-judging',
    ['replay.judging-requested'],
    (event) => reactions.requestingJudging.requested(event),
    { callsOut: true },
  ),
  subscribing<ChangeJudged>(
    'replays.record-replay-run-judged',
    ['change-judging.judged'],
    (event) =>
      reactions.judging.changeJudged(event.attempt, event.runId, event.verdict),
  ),
  subscribing<ChangeJudged>(
    'replays.record-judge-proposal-mark',
    ['change-judging.judged'],
    (event) =>
      isProposalAttempt(event.attempt)
        ? reactions.proposingJudgeClaims.marked(
            event.runId,
            event.verdict,
            proposalMarkOf(event.attempt),
          )
        : Promise.resolve(),
  ),
  subscribing<ChangeJudgingFailed>(
    'replays.record-judge-proposal-mark-failure',
    ['change-judging.failed'],
    (event) =>
      isProposalAttempt(event.attempt)
        ? reactions.proposingJudgeClaims.marked(
            event.runId,
            null,
            proposalMarkOf(event.attempt),
          )
        : Promise.resolve(),
  ),
  subscribing<ReplayStarted>(
    'replays.judge-own-work-of-sent-back-runs',
    ['replay.started'],
    (event) => reactions.judgingOwnWork.replayStarted(event.replayId),
  ),
  subscribing<ChangeJudged>(
    'replays.record-own-work-judged',
    ['change-judging.judged'],
    (event) =>
      event.attempt === OWN_WORK_ATTEMPT
        ? reactions.judgingOwnWork.judged(event.runId, event.verdict)
        : Promise.resolve(),
  ),
  subscribing<ChangeJudgingFailed>(
    'replays.record-own-work-unjudged',
    ['change-judging.failed'],
    (event) =>
      event.attempt === OWN_WORK_ATTEMPT
        ? reactions.judgingOwnWork.failed(event.runId, event.failure.code)
        : Promise.resolve(),
  ),
  subscribing<ReplayDeleted>(
    'replays.delete-own-work-judgments',
    ['replay.deleted'],
    (event) => reactions.judgingOwnWork.replayDeleted(event.replayId),
  ),
  subscribing<ChangeStackReadyIntegrationEvent | ChangeCheckedIntegrationEvent>(
    'replays.recheck-own-work',
    [CHANGE_STACK_READY, CHANGE_CHECKED],
    (event) => reactions.judgingOwnWork.changeReviewed(event.runId),
  ),
  subscribing<OwnWorkJudged | OwnWorkRechecked>(
    'replays.record-calibration-after-own-work-judged',
    ['own-work.judged', 'own-work.rechecked'],
    (event) => reactions.calibrating.ownWorkJudged(event.replayId),
  ),
  subscribing<OwnWorkJudged>(
    'replays.propose-judge-claims-after-own-work-judged',
    ['own-work.judged'],
    (event) => reactions.proposingJudgeClaims.ownWorkJudged(event.replayId),
    { callsOut: true },
  ),
  subscribing<ChangeJudgingFailed>(
    'replays.record-replay-run-unjudged',
    ['change-judging.failed'],
    (event) =>
      reactions.judging.changeJudgingFailed(
        event.attempt,
        event.runId,
        event.failure.code,
      ),
  ),
  subscribing<ReplayEntryConcluded>(
    'replays.stop-failed-checks',
    ['replay.entry-concluded'],
    (event) => reactions.stoppingFailedChecks.concluded(event),
  ),
  subscribing<ReplayEntryConcluded>(
    'replays.size-seed-calibration',
    ['replay.entry-concluded'],
    (event) => reactions.sizingSeeds.entryConcluded(event),
  ),
  subscribing<ReplayEntryConcluded>(
    'replays.stop-mispriced-calibration',
    ['replay.entry-concluded'],
    (event) => reactions.stoppingMispriced.entryConcluded(event),
  ),
  subscribing<ReplayEntryConcluded>(
    'replays.reproduce-pattern-from-seed-entries',
    ['replay.entry-concluded'],
    (event) => reactions.searching.entryConcluded(event),
  ),
  subscribing<ReplayEntryConcluded>(
    'replays.find-replays-to-pair',
    ['replay.entry-concluded'],
    (event) => reactions.pairing.concluded(event),
    { callsOut: true },
  ),
  subscribing<AssistSessionSettledIntegrationEvent>(
    'replays.wake-change-judging-after-assist-session-settled',
    [ASSIST_SESSION_SETTLED],
    (event) =>
      reactions.wakingChangeJudgings.sessionSettled(settledSessionOf(event)),
  ),
  // Records what the session cost, then stops its replay at a ceiling that judging reached: in that order, so the stop reads this session's spend (R10-21).
  subscribing<AssistSessionSpentIntegrationEvent>(
    'replays.record-judge-spend-of-search',
    [ASSIST_SESSION_SPENT],
    async (event) => {
      await reactions.judgeSpend.spent({
        workspaceId: event.workspaceId,
        purpose: event.purpose,
        key: event.key,
        amount: event.amount,
        currency: event.currency,
      });
      await reactions.judgedCeilings.judged({
        workspaceId: event.workspaceId,
        purpose: event.purpose,
        key: event.key,
      });
    },
  ),
  subscribing<SearchMonthNearlySpent>(
    'replays.notice-search-month-nearly-spent',
    ['line-search-budget.nearly-spent'],
    (event) => reactions.noticingResults.monthNearlySpent(event),
    { callsOut: true },
  ),
  subscribing<AssistSessionSettledIntegrationEvent>(
    'replays.wake-side-by-side-judging-after-assist-session-settled',
    [ASSIST_SESSION_SETTLED],
    (event) =>
      reactions.wakingSideBySideJudgings.sessionSettled(
        settledSessionOf(event),
      ),
  ),
  subscribing<ReplaySideBySideJudgingRequested>(
    'replays.request-side-by-side-judging',
    ['replay.side-by-side-judging-requested'],
    (event) => reactions.requestingSideBySideJudging.requested(event),
    { callsOut: true },
  ),
  subscribing<SideBySideJudged>(
    'replays.record-side-by-side-judged',
    ['side-by-side-judging.judged'],
    (event) =>
      reactions.paired.paired(event.runId, event.otherRunId, event.verdict),
  ),
  subscribing<SideBySideJudgingFailed>(
    'replays.record-side-by-side-unjudged',
    ['side-by-side-judging.failed'],
    (event) =>
      reactions.paired.failed(
        event.runId,
        event.otherRunId,
        event.failure.code,
      ),
  ),
  subscribing<ReplayRejudgingRequested>(
    'replays.request-calibration-run-rejudging',
    ['replay.rejudging-requested'],
    (event) => reactions.requestingRejudging.requested(event),
    { callsOut: true },
  ),
  subscribing<ReplayRecheckRequested>(
    'replays.request-calibration-run-recheck',
    ['replay.recheck-requested'],
    (event) => reactions.requestingRecheck.requested(event),
    { callsOut: true },
  ),
  subscribing<TrialChangeRecheckedIntegrationEvent>(
    'replays.record-calibration-run-rechecked',
    [TRIAL_CHANGE_RECHECKED],
    (event) => reactions.reviewing.rechecked(event.runId),
  ),
  subscribing<
    ReplaySetEntriesChanged | ReplaySetDeleted | ReplaySetStationGone
  >(
    'replays.hold-starting-points-of-replay-set',
    [
      'replay-set.entries-changed',
      'replay-set.deleted',
      'replay-set.station-gone',
    ],
    (event) => reactions.startingPointHolds.changed(event.setId),
    { callsOut: true },
  ),
  subscribing<DispatchEndedIntegrationEvent>(
    'replays.keep-replay-set-of-station',
    [DISPATCH_ENDED],
    (event) =>
      reactions.keeping.onRunEnded(
        event.stationId,
        WorkspaceId.of(event.workspaceId),
        event.driver === 'person',
      ),
  ),
  subscribing<ReplaySetCreated>(
    'replays.schedule-searches-of-created-set',
    ['replay-set.created'],
    (event) => reactions.keeping.onSetCreated(event.setId),
  ),
  subscribing<ReplayStopped>(
    'replays.stop-runs-of-stopped-replay',
    ['replay.stopped'],
    (event) => reactions.cancellingRuns.stopped(event),
    { callsOut: true },
  ),
  subscribing<ReplayStopped>(
    'replays.wake-judgings-of-stopped-replay',
    ['replay.stopped'],
    (event) => reactions.wakingUnneededJudgings.ofReplay(event.replayId),
  ),
  // The replays at their ceiling, which do not stop with their search.
  subscribing<SearchEnded | SearchGateSettled>(
    'replays.wake-judgings-of-ended-search',
    ['search.ended', 'search.gate-settled'],
    (event) => reactions.wakingUnneededJudgings.ofSearch(event.searchId),
  ),
  subscribing<ReplayDeleted>(
    'replays.stop-runs-of-deleted-replay',
    ['replay.deleted'],
    (event) => reactions.cancellingRuns.stopped(event),
    { callsOut: true },
  ),
  subscribing<ReplayDeleted>(
    'replays.delete-run-decisions-of-deleted-replay',
    ['replay.deleted'],
    (event) => reactions.deletingRunDecisions.ofReplay(event.replayId),
    { callsOut: true },
  ),
  subscribing<ReplayCeilingReached>(
    'replays.cancel-runs-of-replay-that-reached-its-ceiling',
    ['replay.ceiling-reached'],
    (event) => reactions.cancellingRuns.ceilingReached(event.runs),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-replay-sets-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deleting.setsOfTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-candidates-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deleting.candidatesOfTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<ReplaySetDeleted>(
    'replays.delete-replays-of-deleted-set',
    ['replay-set.deleted'],
    (event) => reactions.deleting.replaysOfSet(event.setId),
    { callsOut: true },
  ),
  subscribing<ReplaySetDeleted>(
    'replays.delete-calibrations-of-deleted-set',
    ['replay-set.deleted'],
    (event) => reactions.deleting.calibrationsOfSet(event.setId),
  ),
  subscribing<ReplayBaselineRequested>(
    'replays.start-wanted-baseline',
    ['replay.baseline-requested'],
    (event) => reactions.baselines.requested(event),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.record-sets-at-stations-gone-from-changed-line',
    [LINE_CHANGED],
    (event) => reactions.lineChanges.stationsLeft(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.stop-stale-oracles-of-changed-line',
    [LINE_CHANGED],
    (event) =>
      reactions.lineChanges.staleOraclesStopped(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<ReplayEnded>(
    'replays.start-oracle-after-baseline',
    ['replay.ended'],
    (event) => reactions.oracles.baselineEnded(event),
    { callsOut: true },
  ),
  subscribing<ReplayEnded>(
    'replays.record-search-replay-ended',
    ['replay.ended'],
    (event) => reactions.searching.replayEnded(event),
  ),
  subscribing<ReplayEnded>(
    'replays.record-replay-calibration',
    ['replay.ended'],
    (event) => reactions.calibrating.replayEnded(event),
  ),
  subscribing<ReplayEnded>(
    'replays.propose-judge-claims',
    ['replay.ended'],
    (event) => reactions.proposingJudgeClaims.replayEnded(event),
    { callsOut: true },
  ),
  subscribing<TeamJudgeChangedIntegrationEvent>(
    'replays.start-search-replays-held-for-the-team-judge',
    [TEAM_JUDGE_CHANGED],
    (event) =>
      reactions.startingSearchReplays.judgeChanged(TeamId.of(event.teamId)),
    // Each start is its own transaction, so it never holds one search while it waits for another.
    { callsOut: true },
  ),
  subscribing<TeamJudgeChangedIntegrationEvent>(
    'replays.start-check-replays-held-for-the-team-judge',
    [TEAM_JUDGE_CHANGED],
    (event) =>
      reactions.startingCheckReplays.judgeChanged(TeamId.of(event.teamId)),
    // Each start is its own transaction, so it never holds one check, or its set, while it waits for another.
    { callsOut: true },
  ),
  subscribing<TeamJudgeChangedIntegrationEvent>(
    'replays.stop-replays-of-a-changed-judge',
    [TEAM_JUDGE_CHANGED],
    (event) =>
      reactions.stoppingReplaysOfChangedJudge.judgeChanged(
        TeamId.of(event.teamId),
      ),
  ),
  subscribing<TeamJudgeChangedIntegrationEvent>(
    'replays.release-judgings-held-for-the-team-judge',
    [TEAM_JUDGE_CHANGED],
    (event) =>
      reactions.releasingHeldJudgings.judgeChanged(TeamId.of(event.teamId)),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.wake-judge-waiting-on-month-of-changed-line',
    [LINE_CHANGED],
    (event) =>
      reactions.wakingJudgesOnMonth.lineChanged(
        LineId.of(event.lineId),
        event.deleted,
      ),
    { callsOut: true },
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.resume-paused-calibrations-of-changed-line',
    [LINE_CHANGED],
    async (event) => {
      if (!event.deleted) {
        await reactions.resumingPaused.lineChanged(LineId.of(event.lineId));
      }
    },
    { callsOut: true },
  ),
  subscribing<ReplayResumed>(
    'replays.release-judgings-held-for-a-resumed-calibration',
    ['replay.resumed'],
    (event) => reactions.releasingHeldJudgings.replayResumed(event.teamId),
  ),
  subscribing<ReplaySpendChanged>(
    'replays.record-search-replay-spend',
    ['replay.spend-changed'],
    (event) => reactions.searching.replaySpendChanged(event),
  ),
  subscribing<RunEndedIntegrationEvent>(
    'replays.record-search-run-ended',
    [RUN_ENDED],
    async (event) => {
      if (!requestedASearch(event)) {
        return;
      }

      await reactions.searching.runEnded({
        runId: event.runId,
        outcome: runResultOf(event.outcome),
        asked: event.askedAPerson,
        started: event.started,
        endedAt: new Date(event.endedAt),
      });
    },
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'replays.record-search-run-usage',
    [RUN_USAGE_RECORDED],
    async (event) => {
      if (!requestedASearch(event)) {
        return;
      }

      await reactions.searching.usageRecorded(event.runId, spentOf(event));
    },
  ),
  subscribing<SearchIterationRequested>(
    'replays.dispatch-search-iteration',
    ['search.iteration-requested'],
    (event) => reactions.iterating.requested(event.searchId),
    { callsOut: true },
  ),
  subscribing<SearchHoldingOutRequested>(
    'replays.hold-out-search',
    ['search.holding-out-requested'],
    (event) => reactions.holdingOut.requested(event.searchId),
  ),
  subscribing<SearchEnded>(
    'replays.pick-candidate-of-finished-search',
    ['search.ended'],
    (event) => reactions.picking.searchEnded(event),
  ),
  subscribing<SearchGateSettled>(
    'replays.pick-candidate-of-settled-gate',
    ['search.gate-settled'],
    (event) => reactions.picking.gateSettled(event.searchId),
  ),
  subscribing<SearchCandidatePicked>(
    'replays.open-config-pull-request-of-picked-candidate',
    ['search.candidate-picked'],
    (event) => reactions.picking.candidatePicked(event),
    { callsOut: true },
  ),
  subscribing<
    ConfigPullRequestMerged | ConfigPullRequestClosed | ConfigPullRequestFailed
  >(
    'replays.pick-again-once-config-pull-request-settled',
    [
      'config-pull-request.merged',
      'config-pull-request.closed',
      'config-pull-request.failed',
    ],
    (event) => reactions.picking.pullRequestSettled(event.pullRequestId),
  ),
  subscribing<ConfigPullRequestOpened>(
    'replays.notice-config-pull-request-opened',
    ['config-pull-request.opened'],
    (event) => reactions.noticingResults.pullRequestOpened(event),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestFailed>(
    'replays.notice-config-pull-request-failed',
    ['config-pull-request.failed'],
    (event) => reactions.noticingResults.pullRequestFailed(event),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestBlocked>(
    'replays.notice-config-pull-request-blocked',
    ['config-pull-request.blocked'],
    (event) => reactions.noticingResults.pullRequestBlocked(event),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestUnblocked>(
    'replays.end-notice-of-waiting-config-pull-request',
    ['config-pull-request.unblocked'],
    (event) => reactions.noticingResults.pullRequestUnblocked(event),
  ),
  subscribing<ConfigPullRequestOpened>(
    'replays.close-stale-config-pull-request-once-opened',
    ['config-pull-request.opened'],
    (event) => reactions.following.check(event.pullRequestId),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.close-stale-config-pull-requests-of-changed-line',
    [LINE_CHANGED],
    (event) => reactions.following.lineChanged(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'replays.record-config-pull-request-closed',
    [PULL_REQUEST_CLOSED],
    (event) =>
      reactions.following.closedOnHost({
        workspaceId: WorkspaceId.of(event.workspaceId),
        repository: Repository.of(event.repository),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        hostId: event.gitHubId,
        merged: event.merged,
        at: nonEmpty(event.closedAt) ? new Date(event.closedAt) : null,
        stateAt: nonEmpty(event.stateAt) ? new Date(event.stateAt) : null,
      }),
  ),
  subscribing<PullRequestReopenedIntegrationEvent>(
    'replays.record-config-pull-request-reopened',
    [PULL_REQUEST_REOPENED],
    (event) =>
      reactions.following.reopenedOnHost({
        workspaceId: WorkspaceId.of(event.workspaceId),
        repository: Repository.of(event.repository),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        hostId: event.gitHubId,
        at: nonEmpty(event.reopenedAt) ? new Date(event.reopenedAt) : null,
        stateAt: nonEmpty(event.stateAt) ? new Date(event.stateAt) : null,
      }),
    { callsOut: true },
  ),
  subscribing<PullRequestUpdatedIntegrationEvent>(
    'replays.record-config-pull-request-reverted',
    [PULL_REQUEST_UPDATED],
    async (event) => {
      if (!nonEmpty(event.revertedBy)) {
        return;
      }

      await reactions.following.revertedOnHost({
        workspaceId: WorkspaceId.of(event.workspaceId),
        repository: Repository.of(event.repository),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        hostId: null,
        revertedBy: PullRequestUrl.of(event.revertedBy),
        reason: event.revertedBecause,
        at: new Date(event.updatedAt),
      });
    },
  ),
  subscribing<ConfigPullRequestMerged>(
    'replays.record-station-improved-by-merge',
    ['config-pull-request.merged'],
    (event) => reactions.schedules.improved(event),
  ),
  subscribing<ConfigPullRequestClosed>(
    'replays.remember-config-rejected-by-person',
    ['config-pull-request.closed'],
    (event) => reactions.schedules.rejected(event),
  ),
  subscribing<ConfigPullRequestReopened>(
    'replays.forget-rejection-of-reopened-config',
    ['config-pull-request.reopened'],
    (event) => reactions.schedules.reopened(event),
  ),
  subscribing<SearchPickDeclined>(
    'replays.advise-on-search-stalled-outside-config',
    ['search.pick-declined'],
    (event) => reactions.noticingResults.pickDeclined(event),
    { callsOut: true },
  ),
  subscribing<SearchPickDeclined>(
    'replays.advise-on-search-left-to-a-person',
    ['search.pick-declined'],
    (event) => reactions.noticingResults.leftToAPerson(event),
    { callsOut: true },
  ),
  subscribing<SearchPickDeclined>(
    'replays.notice-requesters-of-declined-search',
    ['search.pick-declined'],
    (event) => reactions.noticingResults.requestersOfDecline(event),
    { callsOut: true },
  ),
  subscribing<SearchCandidatePicked>(
    'replays.notice-requesters-of-other-pick',
    ['search.candidate-picked'],
    (event) => reactions.noticingResults.requestersOfOtherPick(event),
    { callsOut: true },
  ),
  subscribing<SearchEnded>(
    'replays.notice-requesters-of-stopped-search',
    ['search.ended'],
    (event) => reactions.noticingResults.requestersOfStop(event),
    { callsOut: true },
  ),
  subscribing<StationSearchSkipped>(
    'replays.notice-skipped-station-search',
    ['station-search-schedule.skipped'],
    (event) => reactions.noticingResults.skipped(event),
    { callsOut: true },
  ),
  subscribing<StationAlertFiredIntegrationEvent>(
    'replays.search-station-after-alert',
    [STATION_ALERT_FIRED],
    (event) => reactions.schedules.alerted(StationId.of(event.stationId)),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.look-again-at-searches-of-changed-line',
    [LINE_CHANGED],
    (event) => reactions.schedules.lineChanged(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.stop-searches-turned-off-in-changed-line',
    [LINE_CHANGED],
    (event) => reactions.turningOff.lineChanged(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<ReplaySetEntriesChanged>(
    'replays.wake-search-schedule-of-changed-set',
    ['replay-set.entries-changed'],
    (event) => reactions.schedules.setChanged(event.setId),
  ),
  subscribing<ReplaySetDeleted | ReplaySetStationGone>(
    'replays.delete-search-schedule-of-gone-set',
    ['replay-set.deleted', 'replay-set.station-gone'],
    (event) => reactions.schedules.setGone(event.setId),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.forget-judge-refusals-of-deleted-team',
    [TEAM_DELETED],
    (event) =>
      reactions.releasingHeldJudgings.teamDeleted(TeamId.of(event.teamId)),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-search-schedules-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.schedules.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<SearchEnded>(
    'replays.refund-requests-of-ended-search',
    ['search.ended'],
    (event) => reactions.schedules.searchEnded(event),
  ),
  subscribing<SearchEnded>(
    'replays.cancel-ended-search',
    ['search.ended'],
    (event) => reactions.cancellingSearches.ended(event),
    { callsOut: true },
  ),
  subscribing<SearchGateSettled>(
    'replays.cancel-replays-of-stopped-gate',
    ['search.gate-settled'],
    (event) => reactions.cancellingSearches.gateSettled(event),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-searches-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingSearches.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<SearchDeleted>(
    'replays.cancel-run-of-deleted-search',
    ['search.deleted'],
    (event) => reactions.deletingSearches.cancelRunOf(event),
    { callsOut: true },
  ),
  subscribing<ReplaySetStationGone>(
    'replays.end-search-of-gone-station',
    ['replay-set.station-gone'],
    (event) => reactions.deletingSearches.stationGone(event.setId),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-replay-checks-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingChecks.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<ReplaySetDeleted>(
    'replays.delete-replay-checks-of-deleted-set',
    ['replay-set.deleted'],
    (event) => reactions.deletingChecks.ofSet(event.setId),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-judge-proposals-of-deleted-team',
    [TEAM_DELETED],
    (event) =>
      reactions.proposingJudgeClaims.ofTeamDeleted(TeamId.of(event.teamId)),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-config-pull-requests-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingPullRequests.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-change-judgings-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingChangeJudgings.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-side-by-side-judgings-of-deleted-team',
    [TEAM_DELETED],
    (event) =>
      reactions.deletingSideBySideJudgings.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-line-search-budgets-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingBudgets.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-replay-run-decisions-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.deletingRunDecisions.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<SearchReplaysPlanned>(
    'replays.start-planned-search-replays',
    ['search.replays-planned'],
    (event) => reactions.startingSearchReplays.planned(event),
    { callsOut: true },
  ),
  subscribing<ReplayCheckStarted>(
    'replays.start-replay-of-started-check',
    ['replay.check-started'],
    (event) => reactions.startingCheckReplays.started(event),
    { callsOut: true },
  ),
  subscribing<ReplayCheckStarted>(
    'replays.stop-superseded-checks',
    ['replay.check-started'],
    (event) => reactions.stoppingSupersededChecks.started(event),
    { callsOut: true },
  ),
];
