import type { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import type { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import type { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import {
  type RecordCorrections,
  submittedReviewOf,
} from '@maintenance/application/services/record-corrections.service';
import type { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import type { CorrectionCausedOutside } from '@maintenance/domain/events/correction-caused-outside.event';
import type { CorrectionFaultChanged } from '@maintenance/domain/events/correction-fault-changed.event';
import type { CorrectionFoundNoFault } from '@maintenance/domain/events/correction-found-no-fault.event';
import type { CorrectionRestored } from '@maintenance/domain/events/correction-restored.event';
import type { CorrectionRetracted } from '@maintenance/domain/events/correction-retracted.event';
import type { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import type { PatternChangeWorse } from '@maintenance/domain/events/pattern-change-worse.event';
import type { PatternChecked } from '@maintenance/domain/events/pattern-checked.event';
import type { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import type { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import type { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import type { PatternRevertOver } from '@maintenance/domain/events/pattern-revert-over.event';
import type { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import type { PatternSearchedAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import type { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import type { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import type { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import {
  ASSIST_SESSION_SETTLED,
  type AssistSessionSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/assist-session-settled.integration-event';
import {
  CONFIG_PULL_REQUEST_SETTLED,
  type ConfigPullRequestSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/config-pull-request-settled.integration-event';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_OPENED,
  type PullRequestOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import {
  PULL_REQUEST_PUSHED,
  type PullRequestPushedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-pushed.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import {
  REPLAY_LET_GO_OF_SET,
  type ReplayLetGoOfSetIntegrationEvent,
} from '@shared-kernel/application/integration-events/replay-let-go-of-set.integration-event';
import {
  REVIEW_COMMENT_RECEIVED,
  type ReviewCommentReceivedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import {
  REVIEW_DISMISSED,
  type ReviewDismissedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-dismissed.integration-event';
import {
  REVIEW_SUBMITTED,
  type ReviewSubmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import {
  RUN_ENDED,
  type RunEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  SEARCH_SETTLED,
  type SearchSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-settled.integration-event';
import {
  SEARCH_TERMS_CHANGED,
  type SearchTermsChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-terms-changed.integration-event';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  TASK_COMPLETED,
  type TaskCompletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-completed.integration-event';
import {
  TASK_DELETED,
  type TaskDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import {
  TASK_FINISHED,
  type TaskFinishedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-finished.integration-event';
import {
  TASK_HELD,
  type TaskHeldIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-held.integration-event';
import {
  TASK_NOTED,
  type TaskNotedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-noted.integration-event';
import {
  TASK_PASSED,
  type TaskPassedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-passed.integration-event';
import {
  TASK_TURN_AWAITED,
  type TaskTurnAwaitedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  WORKSPACE_DELETED,
  type WorkspaceDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { requestsAPerson } from '@shared-kernel/domain/value-objects/handover-word';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A task run whose agent handed its task to a person: the work context asks task runs as owner work, kind task.
const handedBackTaskOf = (event: RunEndedIntegrationEvent): string | null =>
  event.requester.owner === 'work' &&
  event.requester.kind === 'task' &&
  event.outcome === 'completed' &&
  event.report !== null &&
  requestsAPerson(event.report.next)
    ? event.requester.id
    : null;

const linesOf = (
  event: ReviewCommentReceivedIntegrationEvent,
): { start: number; end: number } | null => {
  if (event.subject !== 'line' || event.line === null) {
    return null;
  }

  const start = event.startLine ?? event.line;

  return start <= event.line ? { start, end: event.line } : null;
};

export const maintenanceSubscribers = (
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
): readonly DomainEventSubscriber[] => [
  subscribing<
    CorrectionRetracted | CorrectionRestored | CorrectionCausedOutside
  >(
    'maintenance.judge-run-again-after-send-back-cause-changed',
    [
      'correction.retracted',
      'correction.restored',
      'correction.caused-outside',
    ],
    (event) => retractions.runJudgedAgain(event.runId),
  ),
  // A correction that faults the run's own work fails it at its station, so Insights judges it again once that changes.
  subscribing<CorrectionFaultChanged>(
    'maintenance.judge-run-again-after-correction-fault-changed',
    ['correction.fault-changed'],
    (event) => retractions.runJudgedAgain(event.runId),
  ),
  // Calibration reads its sides from Insights' verdicts, so its readings are read again too.
  subscribing<CorrectionFaultChanged>(
    'maintenance.reread-calibrations-after-correction-fault-changed',
    ['correction.fault-changed'],
    (event) =>
      retractions.calibrationsReread(event.stationId, event.correctionId),
  ),
  // A reading judges its sides afresh, so it need not wait for the run to be judged again above (R11-P3-34). One a correction held off its sides while it awaited grouping is read again once grouping found no mistake (R11-P3-49 follow-up).
  subscribing<
    | CorrectionRetracted
    | CorrectionRestored
    | CorrectionCausedOutside
    | CorrectionFoundNoFault
  >(
    'maintenance.reread-calibrations-after-correction-retracted',
    [
      'correction.retracted',
      'correction.restored',
      'correction.caused-outside',
      'correction.found-no-fault',
    ],
    (event) =>
      retractions.calibrationsReread(event.stationId, event.correctionId),
  ),
  subscribing<ReviewDismissedIntegrationEvent>(
    'maintenance.retract-correction-of-dismissed-review',
    [REVIEW_DISMISSED],
    (event) =>
      retractions.reviewDismissed(
        WorkspaceId.of(event.workspaceId),
        event.reviewId,
      ),
  ),
  subscribing<TaskNotedIntegrationEvent>(
    'maintenance.record-correction-from-message',
    [TASK_NOTED],
    (event) =>
      recording.noted(TaskId.of(event.taskId), event.position, event.noteKind),
  ),
  subscribing<TaskActedOnIntegrationEvent>(
    'maintenance.record-correction-from-action',
    [TASK_ACTED_ON],
    (event) =>
      recording.actedOn({
        taskId: TaskId.of(event.taskId),
        action: event.action,
        by: UserId.of(event.by),
        at: new Date(event.at),
        notePosition: event.notePosition ?? null,
      }),
  ),
  subscribing<RunEndedIntegrationEvent>(
    'maintenance.free-slot-of-handed-back-task',
    [RUN_ENDED],
    async (event) => {
      const taskId = handedBackTaskOf(event);

      if (taskId !== null && event.report !== null) {
        await following.handedBack({
          taskId: TaskId.of(taskId),
          suggest: event.report.suggest,
          note: event.report.note,
        });
      }
    },
  ),
  subscribing<TaskTurnAwaitedIntegrationEvent>(
    'maintenance.free-slot-of-task-put-to-a-person',
    [TASK_TURN_AWAITED],
    (event) =>
      event.handsOver
        ? following.turnAwaited(TaskId.of(event.taskId))
        : Promise.resolve(),
  ),
  subscribing<TaskCompletedIntegrationEvent>(
    'maintenance.follow-through-on-completed-task',
    [TASK_COMPLETED],
    (event) => following.taskCompleted(TaskId.of(event.taskId)),
  ),
  subscribing<TaskFinishedIntegrationEvent>(
    'maintenance.sort-corrections-of-finished-task',
    [TASK_FINISHED],
    (event) => recording.finished(TaskId.of(event.taskId)),
  ),
  subscribing<TaskPassedIntegrationEvent>(
    'maintenance.record-correction-from-agent-review',
    [TASK_PASSED],
    (event) =>
      recording.passed({
        taskId: TaskId.of(event.taskId),
        runId: RunId.of(event.runId),
        from: StationId.of(event.from),
        to: StationId.of(event.to),
        at: new Date(event.at),
      }),
  ),
  subscribing<TaskHeldIntegrationEvent>(
    'maintenance.record-correction-from-hold',
    [TASK_HELD],
    (event) =>
      recording.held(
        TaskId.of(event.taskId),
        UserId.of(event.by),
        new Date(event.at),
      ),
  ),
  subscribing<ReviewCommentReceivedIntegrationEvent>(
    'maintenance.record-correction-from-review-comment',
    [REVIEW_COMMENT_RECEIVED],
    async (event, record) => {
      const repository = PullRequestUrl.of(event.pullRequest).repository;

      if (
        event.action !== 'created' ||
        event.byBot ||
        event.inReplyToId !== null ||
        !repository
      ) {
        return;
      }

      await recording.commented({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        repository: repository.value,
        commentId: event.commentId,
        body: event.body,
        path: event.path,
        lines: linesOf(event),
        outside: event.outside,
        reviewedHead: event.commitId,
        at: nonEmpty(event.writtenAt)
          ? new Date(event.writtenAt)
          : record.recordedAt,
      });
    },
  ),
  subscribing<ReviewSubmittedIntegrationEvent>(
    'maintenance.record-correction-from-review',
    [REVIEW_SUBMITTED],
    async (event, record) => {
      const review = submittedReviewOf(
        {
          ...event,
          workspaceId: WorkspaceId.of(event.workspaceId),
          submittedAt: nonEmpty(event.submittedAt)
            ? new Date(event.submittedAt)
            : null,
        },
        record.recordedAt,
      );

      if (!review) {
        return;
      }

      await recording.reviewed(review);
      await retractions.reviewRecorded(
        review.workspaceId,
        review.pullRequest,
        review.reviewId,
      );
    },
  ),
  subscribing<PullRequestPushedIntegrationEvent>(
    'maintenance.record-correction-from-push',
    [PULL_REQUEST_PUSHED],
    async (event) => {
      if (event.byBot) {
        return;
      }

      await recording.pushed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        repository: event.repository,
        head: event.head,
        at: new Date(event.pushedAt),
      });
    },
  ),
  subscribing<PullRequestPushedIntegrationEvent>(
    'maintenance.pair-review-comments-with-agent-push',
    [PULL_REQUEST_PUSHED],
    async (event) => {
      if (!event.byBot) {
        return;
      }

      await recording.agentPushed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        repository: event.repository,
        head: event.head,
        at: new Date(event.pushedAt),
      });
    },
  ),
  subscribing<PullRequestPushedIntegrationEvent>(
    'maintenance.judge-fix-on-pushed-head',
    [PULL_REQUEST_PUSHED],
    (event) =>
      proofs.pushed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        head: event.head,
      }),
    { callsOut: true },
  ),
  subscribing<PullRequestOpenedIntegrationEvent>(
    'maintenance.judge-fix-on-opened-pull-request',
    [PULL_REQUEST_OPENED],
    (event) => proofs.judgeTask(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<PatternChecked>(
    'maintenance.judge-fix-on-history-check',
    ['pattern.checked'],
    (event) => proofs.judgeTask(event.fixedIn),
    { callsOut: true },
  ),
  subscribing<PullRequestUpdatedIntegrationEvent>(
    'maintenance.record-correction-from-revert',
    [PULL_REQUEST_UPDATED],
    async (event) => {
      if (!nonEmpty(event.revertedBy)) {
        return;
      }

      await recording.reverted({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        repository: event.repository,
        revertedBy: event.revertedBy,
        reason: event.revertedBecause,
        at: new Date(event.updatedAt),
      });
    },
  ),
  subscribing<PullRequestUpdatedIntegrationEvent>(
    'maintenance.follow-through-on-reverted-pull-request',
    [PULL_REQUEST_UPDATED],
    async (event, record) => {
      if (!nonEmpty(event.revertedBy)) {
        return;
      }

      await following.reverted({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        revertedBy: event.revertedBy,
        reason: event.revertedBecause,
        recordedAt: record.recordedAt,
      });
    },
    { callsOut: true },
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'maintenance.follow-through-on-closed-pull-request',
    [PULL_REQUEST_CLOSED],
    (event, record) =>
      following.closed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        merged: event.merged,
        closedAt: nonEmpty(event.closedAt) ? new Date(event.closedAt) : null,
        recordedAt: record.recordedAt,
      }),
    { callsOut: true },
  ),
  subscribing<SearchSettledIntegrationEvent>(
    'maintenance.follow-through-on-settled-search',
    [SEARCH_SETTLED],
    (event) => following.searchSettled(WorkspaceId.of(event.workspaceId)),
  ),
  subscribing<ConfigPullRequestSettledIntegrationEvent>(
    'maintenance.follow-through-on-settled-config-pull-request',
    [CONFIG_PULL_REQUEST_SETTLED],
    (event) => following.searchSettled(WorkspaceId.of(event.workspaceId)),
  ),
  subscribing<SearchSettledIntegrationEvent>(
    'maintenance.learn-from-settled-search',
    [SEARCH_SETTLED],
    (event) => learning.searchSettled(event.searchId),
  ),
  subscribing<
    | SearchSettledIntegrationEvent
    | ConfigPullRequestSettledIntegrationEvent
    | SearchTermsChangedIntegrationEvent
  >(
    'maintenance.ask-again-after-search-terms-changed',
    [SEARCH_SETTLED, CONFIG_PULL_REQUEST_SETTLED, SEARCH_TERMS_CHANGED],
    (event, _record, stopping) =>
      reactions.onSearchTermsChanged(
        event.kind === SEARCH_TERMS_CHANGED && event.lineId !== null
          ? {
              lineId: LineId.of(event.lineId),
              stationId:
                event.stationId === null ? null : StationId.of(event.stationId),
            }
          : { workspaceId: WorkspaceId.of(event.workspaceId) },
        stopping,
      ),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestSettledIntegrationEvent>(
    'maintenance.learn-from-settled-config-pull-request',
    [CONFIG_PULL_REQUEST_SETTLED],
    (event) => learning.pullRequestSettled(event.pullRequestId),
  ),
  subscribing<PatternChangeJudged>(
    'maintenance.learn-from-judged-change',
    ['pattern.change-judged'],
    (event) => learning.changeJudged(event),
  ),
  subscribing<PatternReopened>(
    'maintenance.learn-from-reopened-pattern',
    ['pattern.reopened'],
    // A reopen by the before/after verdict is learned from that verdict.
    (event, record) =>
      event.byVerdict === true
        ? Promise.resolve()
        : learning.reopened(event.patternId, event.fixedIn, record.recordedAt),
  ),
  subscribing<AssistSessionSettledIntegrationEvent>(
    'maintenance.wake-grouping-on-assist-session-settled',
    [ASSIST_SESSION_SETTLED],
    (event) => grouping.settled({ purpose: event.purpose, key: event.key }),
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'maintenance.digest-run-of-recorded-usage',
    [RUN_USAGE_RECORDED],
    (event) => digesting.usageRecorded(RunId.of(event.runId), event.attempt),
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'maintenance.detect-usage-patterns-of-digested-run',
    [RUN_USAGE_RECORDED],
    (event) => detecting.digested(RunId.of(event.runId), event.attempt),
  ),
  subscribing<PatternSurfaced>(
    'maintenance.notify-surfaced-pattern',
    ['pattern.surfaced'],
    (event) => reactions.onSurfaced(event),
  ),
  subscribing<PatternSurfaced | PatternSlotFreed>(
    'maintenance.file-waiting-patterns-into-free-slots',
    ['pattern.surfaced', 'pattern.slot-freed'],
    (event, _record, stopping) => reactions.onSlotsMayFill(event, stopping),
    { callsOut: true },
  ),
  subscribing<PatternSearchEnded>(
    'maintenance.notify-ended-pattern-search',
    ['pattern.search-ended'],
    (event) => reactions.onSearchEnded(event),
  ),
  subscribing<PatternSearchedAgain>(
    'maintenance.notify-pattern-searched-again',
    ['pattern.searched-again'],
    (event) => reactions.onSearchedAgain(event),
  ),
  subscribing<PatternSearchEnded>(
    'maintenance.withdraw-left-pattern-search',
    ['pattern.search-ended'],
    (event) => reactions.onSearchLeft(event),
  ),
  subscribing<PatternFixReverted>(
    'maintenance.notify-reverted-pattern-fix',
    ['pattern.fix-reverted'],
    (event) => reactions.onFixReverted(event),
  ),
  subscribing<PatternRevertOver>(
    'maintenance.resolve-notice-of-passed-revert',
    ['pattern.revert-over'],
    (event) => reactions.onRevertOver(event),
  ),
  subscribing<PatternChangeWorse>(
    'maintenance.suggest-reverting-worse-change',
    ['pattern.change-worse'],
    (event) => reactions.onChangeWorse(event),
  ),
  subscribing<PatternChangeWorse>(
    'maintenance.revert-worse-change',
    ['pattern.change-worse'],
    (event) => reactions.revertWorseChange(event),
  ),
  subscribing<PatternSettled>(
    'maintenance.resolve-settled-pattern-notice',
    ['pattern.settled'],
    (event) => reactions.onSettled(event),
  ),
  subscribing<PatternFixJudged>(
    'maintenance.show-fix-verdict-on-its-pull-request',
    ['pattern.fix-judged'],
    (event) => reactions.onFixJudged(event),
    { callsOut: true },
  ),
  subscribing<PatternFixJudged>(
    'maintenance.note-fix-verdict-on-its-task',
    ['pattern.fix-judged'],
    (event) => reactions.onFixVerdictChanged(event),
  ),
  subscribing<PatternReopened>(
    'maintenance.note-reopened-pattern-on-its-fix',
    ['pattern.reopened'],
    (event) => reactions.onReopened(event),
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'maintenance.erase-corrections-of-deleted-task',
    [TASK_DELETED],
    (event) => erasing.taskDeleted(TaskId.of(event.taskId)),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'maintenance.erase-maintenance-of-deleted-line',
    [LINE_CHANGED],
    async (event) => {
      if (event.deleted) {
        await erasing.lineDeleted(LineId.of(event.lineId));
      }
    },
  ),
  subscribing<LineChangedIntegrationEvent>(
    'maintenance.fill-slots-of-changed-line',
    [LINE_CHANGED],
    async (event, _record, stopping) => {
      if (!event.deleted) {
        await reactions.onLineChanged(LineId.of(event.lineId), stopping);
      }
    },
    { callsOut: true },
  ),
  subscribing<ReplayLetGoOfSetIntegrationEvent>(
    'maintenance.ask-again-at-released-station',
    [REPLAY_LET_GO_OF_SET],
    (event, _record, stopping) =>
      reactions.onReplayLetGoOfSet(
        LineId.of(event.lineId),
        StationId.of(event.stationId),
        stopping,
      ),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'maintenance.erase-maintenance-of-deleted-team',
    [TEAM_DELETED],
    (event) => erasing.teamDeleted(TeamId.of(event.teamId)),
  ),
  subscribing<WorkspaceDeletedIntegrationEvent>(
    'maintenance.erase-maintenance-of-deleted-workspace',
    [WORKSPACE_DELETED],
    (event) => erasing.workspaceDeleted(WorkspaceId.of(event.workspaceId)),
  ),
];
