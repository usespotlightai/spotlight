import {
  type ChangeNoticeMapper,
  changedFor,
  changedIn,
  noticing,
} from '@platform/live/change-notices';
import {
  ARTIFACT_TOPIC,
  GOAL_TOPIC,
  CHAT_TOPIC,
  INBOX_TOPIC,
  RUN_TOPIC,
  TASK_TOPIC,
} from '@platform/live/live-topics';
import type { AgentChatOpened } from '@work/domain/events/agent-chat-opened.event';
import type { AgentWoken } from '@work/domain/events/agent-woken.event';
import type { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';
import type { ArtifactPublished } from '@work/domain/events/artifact-published.event';
import type { ArtifactShared } from '@work/domain/events/artifact-shared.event';
import type { ChatApprovalAsked } from '@work/domain/events/chat-approval-asked.event';
import type { ChatApprovalDecided } from '@work/domain/events/chat-approval-decided.event';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import type { ChatHeardFromTask } from '@work/domain/events/chat-heard-from-task.event';
import type { ChatMarkedRead } from '@work/domain/events/chat-marked-read.event';
import type { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import type { ChatMessagesAcknowledged } from '@work/domain/events/chat-messages-acknowledged.event';
import type { ChatPullRequestOpened } from '@work/domain/events/chat-pull-request-opened.event';
import type { ChatReopened } from '@work/domain/events/chat-reopened.event';
import type { ChatResolved } from '@work/domain/events/chat-resolved.event';
import type { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import type { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import type { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import type { ChatStarted } from '@work/domain/events/chat-started.event';
import type { DispatchBriefed } from '@work/domain/events/dispatch-briefed.event';
import type { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import type { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import type { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import type { DispatchSuperseded } from '@work/domain/events/dispatch-superseded.event';
import type { GoalChanged } from '@work/domain/events/goal-changed.event';
import type { InboxRequestAsksChanged } from '@work/domain/events/inbox-request-asks-changed.event';
import type { InboxRequestMarkedRead } from '@work/domain/events/inbox-request-marked-read.event';
import type { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import type { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import type { InboxRequestResolved } from '@work/domain/events/inbox-request-resolved.event';
import type { LineResumed } from '@work/domain/events/line-resumed.event';
import type { NoticeRaised } from '@work/domain/events/notice-raised.event';
import type { NoticeReopened } from '@work/domain/events/notice-reopened.event';
import type { NoticeResolved } from '@work/domain/events/notice-resolved.event';
import type { ProposalAcceptanceFailed } from '@work/domain/events/proposal-acceptance-failed.event';
import type { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import type { ProposalBecameTask } from '@work/domain/events/proposal-became-task.event';
import type { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import type { ProposalRestored } from '@work/domain/events/proposal-restored.event';
import type { ProposalsReplaced } from '@work/domain/events/proposals-replaced.event';
import type { PullRequestOpened } from '@work/domain/events/pull-request-opened.event';
import type { PullRequestReviewTaken } from '@work/domain/events/pull-request-review-taken.event';
import type { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import type { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import type { TaskAgentSpoke } from '@work/domain/events/task-agent-spoke.event';
import type { TaskAgentsTagged } from '@work/domain/events/task-agents-tagged.event';
import type { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import type { TaskAnswered } from '@work/domain/events/task-answered.event';
import type { TaskApprovalClaimed } from '@work/domain/events/task-approval-claimed.event';
import type { TaskApprovalReturned } from '@work/domain/events/task-approval-returned.event';
import type { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { TaskAsked } from '@work/domain/events/task-asked.event';
import type { TaskAssigned } from '@work/domain/events/task-assigned.event';
import type { TaskBaseMoved } from '@work/domain/events/task-base-moved.event';
import type { TaskBlockersChanged } from '@work/domain/events/task-blockers-changed.event';
import type { TaskCompleted } from '@work/domain/events/task-completed.event';
import type { TaskConversationRead } from '@work/domain/events/task-conversation-read.event';
import type { TaskConversationReopened } from '@work/domain/events/task-conversation-reopened.event';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskDraftSent } from '@work/domain/events/task-draft-sent.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { TaskFailed } from '@work/domain/events/task-failed.event';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskHeld } from '@work/domain/events/task-held.event';
import type { TaskMarkReleased } from '@work/domain/events/task-mark-released.event';
import type { TaskMarked } from '@work/domain/events/task-marked.event';
import type { TaskMoved } from '@work/domain/events/task-moved.event';
import type { TaskNotedForChat } from '@work/domain/events/task-noted-for-chat.event';
import type { TaskNoted } from '@work/domain/events/task-noted.event';
import type { TaskNotesAcknowledged } from '@work/domain/events/task-notes-acknowledged.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import type { TaskPassed } from '@work/domain/events/task-passed.event';
import type { TaskProposalAcceptanceFailed } from '@work/domain/events/task-proposal-acceptance-failed.event';
import type { TaskProposalBecameTask } from '@work/domain/events/task-proposal-became-task.event';
import type { TaskProposalDismissed } from '@work/domain/events/task-proposal-dismissed.event';
import type { TaskProposalRestored } from '@work/domain/events/task-proposal-restored.event';
import type { TaskProposalsReplaced } from '@work/domain/events/task-proposals-replaced.event';
import type { TaskProposedByRun } from '@work/domain/events/task-proposed-by-run.event';
import type { TaskProposed } from '@work/domain/events/task-proposed.event';
import type { TaskPullRequestClosed } from '@work/domain/events/task-pull-request-closed.event';
import type { TaskPullRequestReopened } from '@work/domain/events/task-pull-request-reopened.event';
import type { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import type { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import type { TaskReopened } from '@work/domain/events/task-reopened.event';
import type { TaskReordered } from '@work/domain/events/task-reordered.event';
import type { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import type { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import type { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import type { TaskRunNotStarted } from '@work/domain/events/task-run-not-started.event';
import type { TaskRunStartDropped } from '@work/domain/events/task-run-start-dropped.event';
import type { TaskSessionKept } from '@work/domain/events/task-session-kept.event';
import type { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import type { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import type { TaskTurnAwaited } from '@work/domain/events/task-turn-awaited.event';
import type { TaskViewWanted } from '@work/domain/events/task-view-wanted.event';

type ChatEvent =
  | ChatDeleted
  | ChatHeardFromTask
  | ChatApprovalAsked
  | ChatApprovalDecided
  | AgentWoken
  | ChatMarkedRead
  | ChatReopened
  | ChatResolved
  | ChatPullRequestOpened
  | ChatMessagesAcknowledged
  | ProposalAcceptanceFailed
  | ProposalBecameTask
  | ProposalDismissed
  | ProposalRestored
  | ProposalsReplaced
  | ChatRunAssigned
  | ChatRunEnded
  | ChatRunNotStarted
  | TaskProposed;

type LinkEvent = TaskBlockersChanged | TaskDeleted;

type TaskEvent =
  | LineResumed
  | TaskCompleted
  | TaskHeld
  | TaskEndingReported
  | TaskNotedForChat
  | InboxRequestResolved
  | InboxRequestAsksChanged
  | InboxRequestMarkedRead
  | TaskNoted
  | TaskReordered
  | TaskPullRequestClosed
  | TaskBaseMoved
  | TaskPullRequestReopened
  | TaskConversationRead
  | TaskNotesAcknowledged
  | TaskRunEnded
  | TaskSessionKept
  | TaskStartedOver
  | TaskDraftSent
  | TaskMarkReleased
  | TaskApprovalReturned
  | TaskApprovalClaimed
  | TaskTurnAwaited
  | InboxRequestOpened
  | InboxRequestReopened
  | TaskActedOn
  | TaskAnswered
  | TaskAsked
  | TaskAskedAgent
  | TaskViewWanted
  | TaskAskLeftToPeople
  | TaskAgentSpoke
  | TaskAgentsTagged
  | TaskToldAgent
  | TaskAnsweredByAgent
  | TaskQuestionOverForAgent
  | TaskQuestionTaken
  | TaskAgentAnswerCorrected
  | TaskAssigned
  | TaskConversationReopened
  | TaskFailed
  | TaskFinished
  | TaskReopened
  | TaskMarked
  | TaskMoved
  | TaskOpened
  | TaskPassed
  | TaskProposedByRun
  | TaskProposalAcceptanceFailed
  | TaskProposalBecameTask
  | TaskProposalDismissed
  | TaskProposalRestored
  | TaskProposalsReplaced
  | PullRequestOpened
  | PullRequestReviewTaken
  | TaskRunAssigned
  | TaskRunDetached
  | TaskRunNotStarted
  | TaskRunStartDropped;

type DispatchEvent =
  | DispatchBriefed
  | DispatchEnded
  | DispatchOrdered
  | DispatchRefused
  | DispatchSuperseded;

type InboxEvent = NoticeRaised | NoticeReopened | NoticeResolved;

const CHAT_KINDS = [
  'chat.deleted',
  'chat.heard-from-task',
  'chat.approval-asked',
  'chat.approval-decided',
  'chat.agent-woken',
  'chat.marked-read',
  'chat.reopened',
  'chat.resolved',
  'chat.messages-acknowledged',
  'chat.proposal-acceptance-failed',
  'chat.proposal-became-task',
  'chat.proposal-dismissed',
  'chat.proposal-restored',
  'chat.proposals-replaced',
  'chat.pull-request-opened',
  'chat.run-assigned',
  'chat.run-ended',
  'chat.run-not-started',
  'chat.task-proposed',
];

const TASK_KINDS = [
  'inbox-request.resolved',
  'inbox-request.asks-changed',
  'inbox-request.marked-read',
  'task.noted',
  'task.reordered',
  'task.pull-request-closed',
  'task.base-moved',
  'task.pull-request-reopened',
  'task.conversation-read',
  'task.notes-acknowledged',
  'task.run-ended',
  'task.run-not-started',
  'task.run-start-dropped',
  'task.session-kept',
  'task.started-over',
  'task.draft-sent',
  'task.mark-released',
  'task.approval-returned',
  'task.approval-claimed',
  'task.turn-awaited',
  'inbox-request.opened',
  'inbox-request.reopened',
  'task.acted-on',
  'task.answered',
  'task.asked',
  'task.asked-agent',
  'task.view-wanted',
  'task.ask-left-to-people',
  'task.agent-spoke',
  'task.answered-by-agent',
  'task.question-over-for-agent',
  'task.question-taken',
  'task.agent-answer-corrected',
  'task.agents-tagged',
  'task.told-agent',
  'task.assigned',
  'task.conversation-reopened',
  'task.completed',
  'task.failed',
  'task.finished',
  'task.reopened',
  'task.held',
  'task.marked',
  'task.moved',
  'task.opened',
  'task.ending-reported',
  'task.noted-for-chat',
  'task.passed',
  'task.proposed-by-run',
  'task.proposal-acceptance-failed',
  'task.proposal-became-task',
  'task.proposal-dismissed',
  'task.proposal-restored',
  'task.proposals-replaced',
  'task.pull-request-opened',
  'task.pull-request-review-taken',
  'task.resumed',
  'task.run-assigned',
  'task.run-detached',
];

const DISPATCH_KINDS = [
  'dispatch.briefed',
  'dispatch.ended',
  'dispatch.ordered',
  'dispatch.refused',
  'dispatch.superseded',
];

const INBOX_KINDS = ['notice.resolved', 'notice.raised', 'notice.reopened'];

// Only the id of a chat goes to everybody in the workspace. Reading it asks who may.
const chatChanged = (
  event: Pick<ChatMessageSent, 'chatId' | 'workspaceId' | 'reader'>,
) => {
  const ids = { chatId: event.chatId.value };

  return event.reader
    ? changedFor(event.reader.value, CHAT_TOPIC, ids)
    : changedIn(event.workspaceId.value, CHAT_TOPIC, ids);
};

export const WORK_CHANGE_NOTICES: readonly ChangeNoticeMapper[] = [
  noticing<ArtifactPublished | ArtifactDeleted>(
    'work.artifact-changed',
    ['artifact.published', 'artifact.deleted'],
    (event) => {
      const ids = { artifactId: event.artifactId.value };

      return event.reader
        ? changedFor(event.reader.value, ARTIFACT_TOPIC, ids)
        : changedIn(event.workspaceId.value, ARTIFACT_TOPIC, ids);
    },
  ),
  noticing<GoalChanged>('work.goal-changed', ['goal.changed'], (event) =>
    changedIn(event.workspaceId.value, GOAL_TOPIC, {
      goalId: event.goalId.value,
    }),
  ),
  noticing<ArtifactShared>(
    'work.artifact-shared',
    ['artifact.shared'],
    (event) =>
      changedIn(event.workspaceId.value, ARTIFACT_TOPIC, {
        artifactId: event.artifactId.value,
      }),
  ),
  noticing<ChatEvent>('work.chat-changed', CHAT_KINDS, chatChanged),
  noticing<ChatStarted>('work.chat-started', ['chat.started'], (event) =>
    chatChanged({
      chatId: event.chatId,
      workspaceId: event.workspaceId,
      reader: event.reader,
    }),
  ),
  noticing<AgentChatOpened>(
    'work.agent-chat-opened',
    ['chat.agent-chat-opened'],
    (event) =>
      chatChanged({
        chatId: event.chatId,
        workspaceId: event.workspaceId,
        reader: null,
      }),
  ),
  noticing<ChatMessageSent>(
    'work.chat-message-sent',
    ['chat.message-sent'],
    chatChanged,
  ),
  noticing<ProposalAccepted>(
    'work.proposal-accepted',
    ['proposal.accepted'],
    (event) =>
      event.origin.kind === 'chat'
        ? chatChanged({
            chatId: event.origin.chatId,
            workspaceId: event.workspaceId,
            reader: event.reader,
          })
        : changedIn(event.workspaceId.value, TASK_TOPIC, {
            taskId: event.origin.taskId.value,
          }),
  ),
  noticing<TaskEvent>('work.task-changed', TASK_KINDS, (event) =>
    changedIn(event.workspaceId.value, TASK_TOPIC, {
      taskId: event.taskId.value,
    }),
  ),
  noticing<LinkEvent>(
    'work.task-links-changed',
    ['task.blockers-changed', 'task.deleted'],
    (event) =>
      changedIn(event.workspaceId.value, TASK_TOPIC, {
        taskId: event.taskId.value,
        links: 'changed',
      }),
  ),
  noticing<DispatchEvent>('work.dispatch-changed', DISPATCH_KINDS, (event) =>
    changedIn(event.workspaceId.value, RUN_TOPIC, { runId: event.runId.value }),
  ),
  noticing<InboxEvent>('work.inbox-changed', INBOX_KINDS, (event) =>
    changedIn(event.workspaceId.value, INBOX_TOPIC, {
      noticeId: event.noticeId.value,
    }),
  ),
];
