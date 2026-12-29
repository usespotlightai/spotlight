import {
  CHAT_STARTED,
  type ChatStartedIntegrationEvent,
} from '@shared-kernel/application/integration-events/chat-started.integration-event';
import {
  DISPATCH_BRIEFED,
  type DispatchBriefedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-briefed.integration-event';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  DISPATCH_SUPERSEDED,
  type DispatchSupersededIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-superseded.integration-event';
import {
  INBOX_REQUEST_OPENED,
  type InboxRequestOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/inbox-request-opened.integration-event';
import {
  LINE_RESUMED,
  type LineResumedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-resumed.integration-event';
import {
  NOTICE_RAISED,
  type NoticeRaisedIntegrationEvent,
} from '@shared-kernel/application/integration-events/notice-raised.integration-event';
import {
  PULL_REQUEST_OPENED,
  type PullRequestOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import {
  PULL_REQUEST_REVIEW_TAKEN,
  type PullRequestReviewTakenIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-review-taken.integration-event';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import {
  TASK_AGENT_ANSWER_CORRECTED,
  type TaskAgentAnswerCorrectedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-agent-answer-corrected.integration-event';
import {
  TASK_ANSWERED_BY_AGENT,
  type TaskAnsweredByAgentIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-answered-by-agent.integration-event';
import {
  TASK_ASK_LEFT_TO_PEOPLE,
  type TaskAskLeftToPeopleIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-ask-left-to-people.integration-event';
import {
  TASK_ASKED,
  type TaskAskedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-asked.integration-event';
import {
  TASK_ASSIGNED,
  type TaskAssignedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-assigned.integration-event';
import {
  TASK_COMPLETED,
  type TaskCompletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-completed.integration-event';
import {
  TASK_CONVERSATION_REOPENED,
  type TaskConversationReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-conversation-reopened.integration-event';
import {
  TASK_DELETED,
  type TaskDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import {
  TASK_FAILED,
  type TaskFailedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-failed.integration-event';
import {
  TASK_FINISHED,
  type TaskFinishedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-finished.integration-event';
import {
  TASK_HELD,
  type TaskHeldIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-held.integration-event';
import {
  TASK_MOVED,
  type TaskMovedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-moved.integration-event';
import {
  TASK_NOTED,
  type TaskNotedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-noted.integration-event';
import {
  TASK_OPENED,
  type TaskOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-opened.integration-event';
import {
  TASK_PASSED,
  type TaskPassedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-passed.integration-event';
import {
  TASK_QUESTION_TAKEN,
  type TaskQuestionTakenIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-question-taken.integration-event';
import {
  TASK_RUN_ASSIGNED,
  type TaskRunAssignedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-run-assigned.integration-event';
import {
  TASK_RUN_RELEASED,
  type TaskRunReleasedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-run-released.integration-event';
import {
  TASK_TURN_AWAITED,
  type TaskTurnAwaitedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import {
  WORKSPACE_NOTICE_RAISED,
  type WorkspaceNoticeRaisedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-notice-raised.integration-event';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';
import type { ChatStarted } from '@work/domain/events/chat-started.event';
import type { DispatchBriefed } from '@work/domain/events/dispatch-briefed.event';
import type { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import type { DispatchSuperseded } from '@work/domain/events/dispatch-superseded.event';
import type { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import type { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import type { LineResumed } from '@work/domain/events/line-resumed.event';
import type { NoticeRaised } from '@work/domain/events/notice-raised.event';
import type { NoticeReopened } from '@work/domain/events/notice-reopened.event';
import type { PullRequestOpened } from '@work/domain/events/pull-request-opened.event';
import type { PullRequestReviewTaken } from '@work/domain/events/pull-request-review-taken.event';
import type { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import type { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import type { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import type { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { TaskAsked } from '@work/domain/events/task-asked.event';
import type { TaskAssigned } from '@work/domain/events/task-assigned.event';
import type { TaskCompleted } from '@work/domain/events/task-completed.event';
import type { TaskConversationReopened } from '@work/domain/events/task-conversation-reopened.event';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskFailed } from '@work/domain/events/task-failed.event';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskHeld } from '@work/domain/events/task-held.event';
import type { TaskMoved } from '@work/domain/events/task-moved.event';
import type { TaskNoted } from '@work/domain/events/task-noted.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import type { TaskPassed } from '@work/domain/events/task-passed.event';
import type { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import type { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import type { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import type { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import type { TaskTurnAwaited } from '@work/domain/events/task-turn-awaited.event';

const taskRunReleased = (
  event: TaskRunEnded | TaskRunDetached,
): TaskRunReleasedIntegrationEvent => ({
  kind: TASK_RUN_RELEASED,
  taskId: event.taskId.value,
  workspaceId: event.workspaceId.value,
  runId: event.runId.value,
});

const inboxRequestOpened = (
  event: InboxRequestOpened | InboxRequestReopened,
): InboxRequestOpenedIntegrationEvent => ({
  kind: INBOX_REQUEST_OPENED,
  inboxRequestId: event.inboxRequestId.value,
  workspaceId: event.workspaceId.value,
  taskId: event.taskId.value,
  at: event.at.toISOString(),
});

// A notice about the whole workspace has no team, so it is published as its own kind.
const noticeRaised = (
  event: NoticeRaised | NoticeReopened,
): NoticeRaisedIntegrationEvent | WorkspaceNoticeRaisedIntegrationEvent =>
  event.teamId
    ? {
        kind: NOTICE_RAISED,
        noticeId: event.noticeId.value,
        workspaceId: event.workspaceId.value,
        teamId: event.teamId.value,
        addressee: event.addressee?.value ?? null,
        at: event.at.toISOString(),
      }
    : {
        kind: WORKSPACE_NOTICE_RAISED,
        noticeId: event.noticeId.value,
        workspaceId: event.workspaceId.value,
        at: event.at.toISOString(),
      };

export const WORK_EVENT_MAPPERS = [
  mapping<DispatchBriefed>(
    'dispatch.briefed',
    (event): DispatchBriefedIntegrationEvent => ({
      kind: DISPATCH_BRIEFED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      taskId: event.taskId?.value ?? null,
      memories: event.memories.briefed.map((each) => each.id),
      omitted: event.memories.omitted.map((each) => each.id),
      driver: event.driver,
    }),
  ),
  mapping<PullRequestOpened>(
    'task.pull-request-opened',
    (event): PullRequestOpenedIntegrationEvent => ({
      kind: PULL_REQUEST_OPENED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      teamId: event.teamId.value,
      url: event.url.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<PullRequestReviewTaken>(
    'task.pull-request-review-taken',
    (event): PullRequestReviewTakenIntegrationEvent => ({
      kind: PULL_REQUEST_REVIEW_TAKEN,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      teamId: event.teamId.value,
      url: event.url.value,
    }),
  ),
  mapping<TaskDeleted>(
    'task.deleted',
    (event): TaskDeletedIntegrationEvent => ({
      kind: TASK_DELETED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
    }),
  ),
  mapping<TaskRunAssigned>(
    'task.run-assigned',
    (event): TaskRunAssignedIntegrationEvent => ({
      kind: TASK_RUN_ASSIGNED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      runId: event.runId.value,
    }),
  ),
  mapping<TaskRunEnded>('task.run-ended', taskRunReleased),
  mapping<TaskRunDetached>('task.run-detached', taskRunReleased),
  mapping<TaskTurnAwaited>(
    'task.turn-awaited',
    (event): TaskTurnAwaitedIntegrationEvent => ({
      kind: TASK_TURN_AWAITED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      runId: event.turn.runId.value,
      attempt: event.turn.attempt,
      handsOver: event.handsOver,
    }),
  ),
  mapping<TaskOpened>('task.opened', (event): TaskOpenedIntegrationEvent => ({
    kind: TASK_OPENED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    teamId: event.teamId.value,
    lineId: event.lineId.value,
    stationId: event.stationId.value,
    by: event.createdBy?.value ?? null,
    at: event.at.toISOString(),
  })),
  mapping<TaskMoved>('task.moved', (event): TaskMovedIntegrationEvent => ({
    kind: TASK_MOVED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    from: event.from.key.value,
    to: event.to.key.value,
    at: event.at.toISOString(),
  })),
  mapping<TaskCompleted>(
    'task.completed',
    (event): TaskCompletedIntegrationEvent => ({
      kind: TASK_COMPLETED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      stationId: event.stationId.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<TaskFinished>(
    'task.finished',
    (event): TaskFinishedIntegrationEvent => ({
      kind: TASK_FINISHED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      stationId: event.stationId.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<DispatchEnded>(
    'dispatch.ended',
    (event): DispatchEndedIntegrationEvent => ({
      kind: DISPATCH_ENDED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      taskId: event.taskId?.value ?? null,
      stationId: event.stationId?.value ?? null,
      driver: event.driver,
      outcome: event.ending.outcome,
      failure: event.ending.failure,
      stopped: event.ending.stopped,
      handsOver: event.handsOver,
    }),
  ),
  mapping<DispatchSuperseded>(
    'dispatch.superseded',
    (event): DispatchSupersededIntegrationEvent => ({
      kind: DISPATCH_SUPERSEDED,
      runId: event.runId.value,
      workspaceId: event.workspaceId.value,
      taskId: event.taskId.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<TaskActedOn>(
    'task.acted-on',
    (event): TaskActedOnIntegrationEvent => ({
      kind: TASK_ACTED_ON,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      stationId: event.stationId.value,
      action: event.action,
      by: event.by.value,
      afterRunId: event.after?.value ?? null,
      at: event.at.toISOString(),
      tool: event.tool?.tool ?? null,
      server: event.tool?.server ?? null,
      notePosition: event.notePosition?.value ?? null,
    }),
  ),
  mapping<TaskNoted>('task.noted', (event): TaskNotedIntegrationEvent => ({
    kind: TASK_NOTED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    position: event.position.value,
    noteKind: event.noteKind,
  })),
  mapping<TaskHeld>('task.held', (event): TaskHeldIntegrationEvent => ({
    kind: TASK_HELD,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    teamId: event.teamId.value,
    holdId: event.holdId.value,
    stationId: event.stationId.value,
    by: event.by.value,
    fromRunId: event.from?.value ?? null,
    at: event.at.toISOString(),
  })),
  mapping<LineResumed>(
    'task.resumed',
    (event): LineResumedIntegrationEvent => ({
      kind: LINE_RESUMED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      teamId: event.teamId.value,
      holdId: event.holdId.value,
      stationId: event.stationId.value,
      by: event.by?.value ?? null,
      fromRunId: event.from?.value ?? null,
      verdict: event.verdict,
      end: event.end,
      turnRunIds: event.turns.map((each) => each.value),
      fromHeads: event.fromHeads.map((each) => each.parts),
      toHeads: event.toHeads.map((each) => each.parts),
      startedAt: event.startedAt.toISOString(),
      endedAt: event.endedAt.toISOString(),
    }),
  ),
  mapping<TaskPassed>('task.passed', (event): TaskPassedIntegrationEvent => ({
    kind: TASK_PASSED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    runId: event.runId.value,
    from: event.from.value,
    to: event.to.value,
    at: event.at.toISOString(),
  })),
  mapping<TaskFailed>('task.failed', (event): TaskFailedIntegrationEvent => ({
    kind: TASK_FAILED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    teamId: event.teamId.value,
    stationId: event.stationId.value,
    runId: event.by?.value ?? null,
    source: event.failure.source,
    code: event.failure.code,
    occurrences: event.failure.occurrences,
    at: event.at.toISOString(),
    driver: event.driver,
  })),
  mapping<TaskAsked>('task.asked', (event): TaskAskedIntegrationEvent => ({
    kind: TASK_ASKED,
    taskId: event.taskId.value,
    workspaceId: event.workspaceId.value,
    stationId: event.stationId.value,
    at: event.at.toISOString(),
    runId: event.by?.value ?? null,
    driver: event.driver,
    runAsked: event.runAsked,
    agentFirst: event.agentFirst,
  })),
  mapping<TaskAskLeftToPeople>(
    'task.ask-left-to-people',
    (event): TaskAskLeftToPeopleIntegrationEvent => ({
      kind: TASK_ASK_LEFT_TO_PEOPLE,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      at: event.at.toISOString(),
      askedAt: event.askedAt.toISOString(),
      ...(event.because ? { because: event.because } : {}),
    }),
  ),
  mapping<TaskQuestionTaken>(
    'task.question-taken',
    (event): TaskQuestionTakenIntegrationEvent => ({
      kind: TASK_QUESTION_TAKEN,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      askedAt: event.askedAt.toISOString(),
      at: event.at.toISOString(),
    }),
  ),
  mapping<TaskAnsweredByAgent>(
    'task.answered-by-agent',
    (event): TaskAnsweredByAgentIntegrationEvent => ({
      kind: TASK_ANSWERED_BY_AGENT,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      askedAt: event.askedAt.toISOString(),
      at: event.at.toISOString(),
    }),
  ),
  mapping<TaskAgentAnswerCorrected>(
    'task.agent-answer-corrected',
    (event): TaskAgentAnswerCorrectedIntegrationEvent => ({
      kind: TASK_AGENT_ANSWER_CORRECTED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      askedAt: event.askedAt.toISOString(),
      at: event.at.toISOString(),
    }),
  ),
  mapping<ChatStarted>(
    'chat.started',
    (event): ChatStartedIntegrationEvent => ({
      kind: CHAT_STARTED,
      chatId: event.chatId.value,
      workspaceId: event.workspaceId.value,
      teamId: event.teamId.value,
      by: event.startedBy.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<TaskAssigned>(
    'task.assigned',
    (event): TaskAssignedIntegrationEvent => ({
      kind: TASK_ASSIGNED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      assignee: event.assignee?.value ?? null,
    }),
  ),
  mapping<TaskConversationReopened>(
    'task.conversation-reopened',
    (event): TaskConversationReopenedIntegrationEvent => ({
      kind: TASK_CONVERSATION_REOPENED,
      taskId: event.taskId.value,
      workspaceId: event.workspaceId.value,
      at: event.at.toISOString(),
    }),
  ),
  mapping<InboxRequestOpened>('inbox-request.opened', inboxRequestOpened),
  mapping<InboxRequestReopened>('inbox-request.reopened', inboxRequestOpened),
  mapping<NoticeRaised>('notice.raised', noticeRaised),
  mapping<NoticeReopened>('notice.reopened', noticeRaised),
] as const;
