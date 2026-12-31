import {
  AGENT_ACTIVE_AGAIN,
  type AgentActiveAgainIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-active-again.integration-event';
import {
  AGENT_CHANGED,
  type AgentChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-changed.integration-event';
import {
  AGENT_CREATED,
  type AgentCreatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-created.integration-event';
import {
  AGENT_DELETED,
  type AgentDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-deleted.integration-event';
import {
  AGENT_REST_BEGAN,
  type AgentRestBeganIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-rest-began.integration-event';
import {
  AGENT_REST_ENDED,
  type AgentRestEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/agent-rest-ended.integration-event';
import {
  CEILING_REACHED,
  type CeilingReachedIntegrationEvent,
} from '@shared-kernel/application/integration-events/ceiling-reached.integration-event';
import {
  CONFIGURATION_CHANGED_AS_CODE,
  type ConfigurationChangedAsCodeIntegrationEvent,
} from '@shared-kernel/application/integration-events/configuration-changed-as-code.integration-event';
import {
  HOST_BECAME_READY,
  type HostBecameReadyIntegrationEvent,
} from '@shared-kernel/application/integration-events/host-became-ready.integration-event';
import {
  HOST_OUTAGE_BEGAN,
  type HostOutageBeganIntegrationEvent,
} from '@shared-kernel/application/integration-events/host-outage-began.integration-event';
import {
  HOST_OUTAGE_ENDED,
  type HostOutageEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/host-outage-ended.integration-event';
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
  ROUTINE_CANCELLED,
  type RoutineCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/routine-cancelled.integration-event';
import {
  RUN_ENDED,
  type RunEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  RUN_SUSPENDED,
  type RunSuspendedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-suspended.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  RUNNER_ACCESS_CREATED,
  type RunnerAccessCreatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/runner-access-created.integration-event';
import {
  RUNNER_POOL_CHANGED,
  type RunnerPoolChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/runner-pool-changed.integration-event';
import {
  SECRET_CHANGED,
  type SecretChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/secret-changed.integration-event';
import {
  TEAM_CREATED,
  type TeamCreatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-created.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  WAKE_UP_ADMITTED,
  type WakeUpAdmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import {
  WAKE_UP_CANCELLED,
  type WakeUpCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-cancelled.integration-event';
import {
  WAKE_UP_LAPSED,
  type WakeUpLapsedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-lapsed.integration-event';
import {
  WAKE_UP_REFUSED,
  type WakeUpRefusedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-refused.integration-event';
import {
  WORKSPACE_CONNECTED,
  type WorkspaceConnectedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-connected.integration-event';
import {
  WORKSPACE_DELETED,
  type WorkspaceDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import {
  WORKSPACE_MEMBER_ACCESS_ENDED,
  type WorkspaceMemberAccessEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-member-access-ended.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { eachOnItsOwn } from '@shared-kernel/application/services/each-on-its-own';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { CancelDetachedRun } from '@work/application/events/handlers/cancel-detached-run.handler';
import type { ProposalAcceptances } from '@work/application/events/handlers/create-task-from-proposal.handler';
import type { DeleteTaskDraft } from '@work/application/events/handlers/delete-task-draft.handler';
import type { DeleteTaskInboxRequests } from '@work/application/events/handlers/delete-task-inbox-requests.handler';
import type { DeleteTaskProposals } from '@work/application/events/handlers/delete-task-proposals.handler';
import type { DeleteTeamChats } from '@work/application/events/handlers/delete-team-chats.handler';
import type { DiscardArtifactFiles } from '@work/application/events/handlers/discard-artifact-files.handler';
import type { DispatchRunEndings } from '@work/application/events/handlers/dispatch-run-endings.handler';
import type { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import type { EnqueueOrderedRun } from '@work/application/events/handlers/enqueue-ordered-run.handler';
import type { FollowGoals } from '@work/application/events/handlers/follow-goals.handler';
import type { KeepAgentWords } from '@work/application/events/handlers/keep-agent-words.handler';
import type { LetGoArtifacts } from '@work/application/events/handlers/let-go-artifacts.handler';
import type { NotifyChannel } from '@work/application/events/handlers/notify-channel.handler';
import type { NotifyOutsideToolsOfNotices } from '@work/application/events/handlers/notify-outside-tools-of-notices.handler';
import type { NotifyOutsideTools } from '@work/application/events/handlers/notify-outside-tools.handler';
import type { OrderChatRun } from '@work/application/events/handlers/order-chat-run.handler';
import type { OrderTaskRun } from '@work/application/events/handlers/order-task-run.handler';
import type { PassOnTasksOfDeletedAgent } from '@work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler';
import type { ReleaseBlockedTasks } from '@work/application/events/handlers/release-blocked-tasks.handler';
import type { ReleaseTakenMarks } from '@work/application/events/handlers/release-taken-marks.handler';
import type { RetargetStackedTasks } from '@work/application/events/handlers/retarget-stacked-tasks.handler';
import type { RetireChatSandbox } from '@work/application/events/handlers/retire-chat-sandbox.handler';
import type { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import type { TakeUpAnsweredRun } from '@work/application/events/handlers/take-up-answered-run.handler';
import {
  type TaskProposalInbox,
  type TaskProposalsChanged,
} from '@work/application/events/handlers/task-proposal-inbox.handler';
import type { TellAdminsOfHostOutages } from '@work/application/events/handlers/tell-admins-of-host-outages.handler';
import type { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import type { TellChatOfTask } from '@work/application/events/handlers/tell-chat-of-task.handler';
import type { TrackTaskPullRequests } from '@work/application/events/handlers/track-task-pull-requests.handler';
import {
  type NewTeam,
  type WelcomeTeam,
} from '@work/application/events/handlers/welcome-team.handler';
import { NOTICED_TASK_EVENT_KINDS } from '@work/application/mappers/bindable-task-event.mapper';
import type { AgentChats } from '@work/application/services/agent-chats.service';
import type { AgentInbox } from '@work/application/services/agent-inbox.service';
import type { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { LookBackAtTasks } from '@work/application/services/look-back-at-tasks.service';
import type { Notices } from '@work/application/services/notices.service';
import type { ReconcileSetup } from '@work/application/services/reconcile-setup.service';
import type { ReleaseSuspendedHolds } from '@work/application/services/release-suspended-holds.service';
import type { RunEndingReactions } from '@work/application/services/run-ending-reactions';
import type { SessionRenewals } from '@work/application/services/session-renewals.service';
import type { TakeTurn } from '@work/application/services/take-turn.service';
import type { TaskQuestions } from '@work/application/services/task-questions.service';
import type { ToolUsedHooks } from '@work/application/services/tool-used-hooks.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';
import type { ChatApprovalAsked } from '@work/domain/events/chat-approval-asked.event';
import type { ChatApprovalDecided } from '@work/domain/events/chat-approval-decided.event';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import type { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import type { ChatReopened } from '@work/domain/events/chat-reopened.event';
import type { ChatResolved } from '@work/domain/events/chat-resolved.event';
import type { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import type { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import type { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import type { ChatStarted } from '@work/domain/events/chat-started.event';
import type { ChatWakeUpMissed } from '@work/domain/events/chat-wake-up-missed.event';
import type { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import type { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import type { GoalChanged } from '@work/domain/events/goal-changed.event';
import type { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import type { NoticeRaised } from '@work/domain/events/notice-raised.event';
import type { ProposalAcceptanceFailed } from '@work/domain/events/proposal-acceptance-failed.event';
import type { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import type { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import type { ProposalRestored } from '@work/domain/events/proposal-restored.event';
import type { ProposalsReplaced } from '@work/domain/events/proposals-replaced.event';
import type { TaskAgentsTagged } from '@work/domain/events/task-agents-tagged.event';
import type { TaskAnswered } from '@work/domain/events/task-answered.event';
import type { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { TaskCompleted } from '@work/domain/events/task-completed.event';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskMarked } from '@work/domain/events/task-marked.event';
import type { TaskNotedForChat } from '@work/domain/events/task-noted-for-chat.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import type { TaskProposed } from '@work/domain/events/task-proposed.event';
import type { TaskPullRequestClosed } from '@work/domain/events/task-pull-request-closed.event';
import type { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import type { TaskReopened } from '@work/domain/events/task-reopened.event';
import type { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import type { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import type { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import type { TaskViewWanted } from '@work/domain/events/task-view-wanted.event';
import type { ToolUsed } from '@work/domain/events/tool-used.event';
import type { NoticedTaskEvent } from '@work/domain/services/outside-notices';
import {
  leftAfterRun,
  type LeftBecause,
} from '@work/domain/value-objects/left-because';

const newTeam = (event: TeamCreatedIntegrationEvent): NewTeam => ({
  teamId: TeamId.of(event.teamId),
  workspaceId: WorkspaceId.of(event.workspaceId),
  owner: UserId.of(event.ownerId),
  origin: event.origin,
});

const OF_WORK = (event: { readonly requester: { readonly owner: string } }) =>
  event.requester.owner === WorkRequesters.owner;

const reactingToEndings = (
  name: string,
  reactions: RunEndingReactions,
  { callsOut } = { callsOut: false },
): DomainEventSubscriber =>
  subscribing<RunEndedIntegrationEvent>(
    name,
    [RUN_ENDED],
    (event) =>
      OF_WORK(event) ? reactions.onRunEnded(event) : Promise.resolve(),
    { callsOut },
  );

// An event of an older version doesn't say its place in the order, so GitHub's time stands in.
const orderOf = (event: PullRequestReopenedIntegrationEvent): Date | null => {
  const at = event.stateAt ?? event.reopenedAt;

  return nonEmpty(at) ? new Date(at) : null;
};

// Why an agent no longer has the question that its run was for.
const endedBecause = (
  event: ChatRunEnded | ChatRunNotStarted,
  run: {
    readonly failed: boolean;
    readonly tookTooLong: boolean;
    readonly mayNotAnswer: boolean;
  },
): LeftBecause => {
  const ended = event.kind === 'chat.run-ended' ? event : null;

  return leftAfterRun({
    tookTooLong: run.tookTooLong,
    mayNotAnswer: run.mayNotAnswer,
    stopped: ended?.stopped === true,
    failed: ended?.keptSession !== true || run.failed,
  });
};

const CANCELLED: Record<
  NonNullable<WakeUpCancelledIntegrationEvent['because']>,
  LeftBecause | null
> = {
  'agent-gone': 'agent-gone',
  'conversation-gone': 'run-failed',
  // Nobody asks for a reason then: the agent has nothing left to answer.
  'question-closed': null,
  'took-too-long': 'too-late',
};

// Why the agent of a wake-up that is over without an answer no longer has the question it was for.
const lostBecause = (
  event:
    | WakeUpRefusedIntegrationEvent
    | WakeUpLapsedIntegrationEvent
    | WakeUpCancelledIntegrationEvent,
): LeftBecause | null => {
  switch (event.kind) {
    case WAKE_UP_REFUSED:
      return event.because;
    case WAKE_UP_LAPSED:
      return 'run-failed';
    case WAKE_UP_CANCELLED:
      return event.because ? CANCELLED[event.because] : null;
  }
};

const isForClosedQuestion = (
  event: Parameters<typeof lostBecause>[0],
): boolean =>
  event.kind === WAKE_UP_CANCELLED && event.because === 'question-closed';

export const workSubscribers = (reactions: {
  handOver: RunEndingReactions;
  answeredRuns: TakeUpAnsweredRun;
  turns: TakeTurn;
  chatOutcomes: RunEndingReactions;
  channel: NotifyChannel;
  welcoming: WelcomeTeam;
  acceptances: ProposalAcceptances;
  outsideTools: NotifyOutsideTools;
  outsideNotices: NotifyOutsideToolsOfNotices;
  taskRuns: OrderTaskRun;
  detachedRuns: CancelDetachedRun;
  chatRuns: OrderChatRun;
  orderedRuns: EnqueueOrderedRun;
  unorderedRuns: DropUnorderedRun;
  dispatchEndings: DispatchRunEndings;
  setup: ReconcileSetup;
  agentChats: AgentChats;
  renewals: SessionRenewals;
  agentWakeUps: AgentWakeUps;
  agentInbox: AgentInbox;
  taskQuestions: TaskQuestions;
  lookBack: LookBackAtTasks;
  agentWords: KeepAgentWords;
  deletingChats: DeleteTeamChats;
  leftTasks: PassOnTasksOfDeletedAgent;
  artifacts: LetGoArtifacts;
  goals: FollowGoals;
  artifactFiles: DiscardArtifactFiles;
  taskInboxRequests: DeleteTaskInboxRequests;
  deletedTaskProposals: DeleteTaskProposals;
  taskProposals: TaskProposalInbox;
  taskDraft: DeleteTaskDraft;
  taskSandbox: RetireTaskSandbox;
  chatSandbox: RetireChatSandbox;
  toolUsedHooks: ToolUsedHooks;
  notices: Notices;
  takenMarks: ReleaseTakenMarks;
  taskPullRequests: TrackTaskPullRequests;
  stackedTasks: RetargetStackedTasks;
  chatsOfTasks: TellChatOfTask;
  chatsOfTaskEndings: TellChatOfTaskEnding;
  blockedTasks: ReleaseBlockedTasks;
  suspendedHolds: ReleaseSuspendedHolds;
  hostOutages: TellAdminsOfHostOutages;
}): readonly DomainEventSubscriber[] => [
  subscribing<HostOutageBeganIntegrationEvent>(
    'work.tell-admins-of-host-outage',
    [HOST_OUTAGE_BEGAN],
    (event) => reactions.hostOutages.began(event),
  ),
  subscribing<HostOutageEndedIntegrationEvent>(
    'work.resolve-host-outage-notices',
    [HOST_OUTAGE_ENDED],
    (event) => reactions.hostOutages.ended(event),
  ),
  subscribing<ToolUsed>(
    'work.fire-hooks-after-tool-used',
    ['tool.used'],
    (event) => reactions.toolUsedHooks.on(event),
  ),
  subscribing<TaskAnswered>(
    'work.take-up-the-run-a-person-answered',
    ['task.answered'],
    (event) => reactions.answeredRuns.on(event),
    { callsOut: true },
  ),
  subscribing<RunSuspendedIntegrationEvent>(
    'work.take-turn',
    [RUN_SUSPENDED],
    (event) =>
      OF_WORK(event)
        ? reactions.turns.take(RunId.of(event.runId), event.attempt)
        : Promise.resolve(),
    { callsOut: true },
  ),
  // A new agent gets its main chat. One that got a harness starts what waited for it.
  subscribing<AgentCreatedIntegrationEvent | AgentChangedIntegrationEvent>(
    'work.follow-agent',
    [AGENT_CREATED, AGENT_CHANGED],
    (event) =>
      reactions.agentChats.follow({
        id: AgentId.of(event.agentId),
        workspaceId: WorkspaceId.of(event.workspaceId),
        teamId: TeamId.of(event.teamId),
        name: event.name,
      }),
  ),
  subscribing<AgentDeletedIntegrationEvent>(
    'work.let-go-chats-of-deleted-agent',
    [AGENT_DELETED],
    async (event) => {
      const agent = AgentId.of(event.agentId);

      await eachOnItsOwn(
        [
          // The chats first: after that nobody can publish for the agent.
          () => reactions.agentChats.letGo(agent),
          () => reactions.artifacts.ofAgent(agent),
          () => reactions.goals.ofAgent(agent),
        ],
        (letGo) => letGo(),
        'Could not delete all that belongs to a deleted agent',
      );
    },
    { callsOut: true },
  ),
  subscribing<ChatStarted>(
    'work.let-go-chat-started-with-deleted-agent',
    ['chat.started'],
    (event) => reactions.agentChats.letGoOfLateStart(event.chatId),
  ),
  subscribing<ChatDeleted>(
    'work.delete-artifacts-of-deleted-chat',
    ['chat.deleted'],
    (event) => reactions.artifacts.ofChat(event.chatId),
    { callsOut: true },
  ),
  subscribing<ArtifactDeleted>(
    'work.discard-files-of-deleted-artifact',
    ['artifact.deleted'],
    (event) => reactions.artifactFiles.on(event),
    { callsOut: true },
  ),
  subscribing<
    AgentActiveAgainIntegrationEvent | AgentRestEndedIntegrationEvent
  >(
    'work.follow-agent-active-again',
    [AGENT_ACTIVE_AGAIN, AGENT_REST_ENDED],
    (event) => reactions.agentChats.activeAgain(event),
    { callsOut: true },
  ),
  subscribing<ChatWakeUpMissed>(
    'work.ask-again-for-missed-wake-up',
    ['chat.wake-up-missed'],
    (event) => reactions.agentChats.missedWakeUp(event),
    { callsOut: true },
  ),
  subscribing<RoutineCancelledIntegrationEvent>(
    'work.tell-chat-of-cancelled-plan',
    [ROUTINE_CANCELLED],
    (event) => reactions.agentChats.planCancelled(event),
  ),
  subscribing<WakeUpAdmittedIntegrationEvent>(
    'work.wake-agent',
    [WAKE_UP_ADMITTED],
    (event) => reactions.agentWakeUps.onAdmitted(event),
    { callsOut: true },
  ),
  subscribing<ChatRunEnded | ChatRunNotStarted>(
    'work.tell-agent-how-wake-up-ended',
    ['chat.run-ended', 'chat.run-not-started'],
    (event) =>
      reactions.agentWakeUps.ended(
        event.chatId,
        event.runId,
        event.kind === 'chat.run-ended' && event.keptSession,
      ),
    { callsOut: true },
  ),
  subscribing<TaskAskedAgent>(
    'work.wake-agent-for-question',
    ['task.asked-agent'],
    (event) => reactions.taskQuestions.onAsked(event),
    { callsOut: true },
  ),
  subscribing<TaskViewWanted>(
    'work.wake-agent-for-view',
    ['task.view-wanted'],
    (event) => reactions.taskQuestions.onViewWanted(event),
    { callsOut: true },
  ),
  subscribing<TaskQuestionOverForAgent>(
    'work.let-agent-sleep-for-closed-question',
    ['task.question-over-for-agent'],
    (event) => reactions.taskQuestions.onOver(event),
    { callsOut: true },
  ),
  subscribing<TaskAgentsTagged>(
    'work.wake-tagged-agents',
    ['task.agents-tagged'],
    (event) => reactions.taskQuestions.onTagged(event),
    { callsOut: true },
  ),
  subscribing<TaskToldAgent>(
    'work.tell-agent-of-answer',
    ['task.told-agent'],
    (event) => reactions.taskQuestions.onTold(event),
  ),
  subscribing<TaskEndingReported>(
    'work.wake-agent-for-ended-task',
    ['task.ending-reported'],
    (event) => reactions.taskQuestions.onEnded(event),
    { callsOut: true },
  ),
  subscribing<
    | WakeUpRefusedIntegrationEvent
    | WakeUpLapsedIntegrationEvent
    | WakeUpCancelledIntegrationEvent
  >(
    'work.leave-question-of-lost-wake-up',
    [WAKE_UP_REFUSED, WAKE_UP_LAPSED, WAKE_UP_CANCELLED],
    async (event) => {
      // The task closed it. Its agent can have it again by now.
      if (!isForClosedQuestion(event)) {
        await reactions.taskQuestions.wakeUpOver(
          AgentId.of(event.agentId),
          event.causes,
          lostBecause(event),
        );
      }
    },
    { callsOut: true },
  ),
  subscribing<WakeUpRefusedIntegrationEvent>(
    'work.tell-chat-of-skipped-look',
    [WAKE_UP_REFUSED],
    (event) => reactions.lookBack.onRefused(event),
  ),
  subscribing<WakeUpRefusedIntegrationEvent>(
    'work.keep-wake-up-that-was-missed',
    [WAKE_UP_REFUSED],
    (event) => reactions.agentWakeUps.refused(event),
  ),
  subscribing<WakeUpLapsedIntegrationEvent | WakeUpCancelledIntegrationEvent>(
    'work.drop-wake-up-that-is-over',
    [WAKE_UP_LAPSED, WAKE_UP_CANCELLED],
    (event) => reactions.agentWakeUps.over(event),
  ),
  subscribing<ChatRunEnded | ChatRunNotStarted>(
    'work.leave-unanswered-question',
    ['chat.run-ended', 'chat.run-not-started'],
    async (event) => {
      const wakeUp = await reactions.agentWakeUps.wakeUpOf(
        event.chatId,
        event.runId,
      );

      if (wakeUp) {
        await reactions.taskQuestions.wakeUpOver(
          wakeUp.agent,
          wakeUp.causes,
          endedBecause(event, wakeUp),
          event.runId,
        );
      }
    },
    { callsOut: true },
  ),
  subscribing<ChatMessageSent>(
    'work.answer-agent-in-inbox',
    ['chat.message-sent'],
    (event) => reactions.agentInbox.answered(event),
  ),
  subscribing<TaskProposed | ProposalAcceptanceFailed | ProposalRestored>(
    'work.show-agent-proposal-in-inbox',
    [
      'chat.task-proposed',
      'chat.proposal-acceptance-failed',
      'chat.proposal-restored',
    ],
    (event) => reactions.agentInbox.proposed(event.chatId, event.position),
  ),
  subscribing<ChatApprovalAsked>(
    'work.show-agent-approval-in-inbox',
    ['chat.approval-asked'],
    (event) => reactions.agentInbox.asksApproval(event.chatId, event.position),
  ),
  subscribing<ChatApprovalDecided>(
    'work.settle-agent-approval',
    ['chat.approval-decided'],
    (event) => reactions.agentInbox.decided(event.chatId, [event.position]),
  ),
  subscribing<ProposalAccepted>(
    'work.settle-accepted-agent-proposal',
    ['proposal.accepted'],
    ({ origin }) =>
      origin.kind === 'chat'
        ? reactions.agentInbox.decided(origin.chatId, [origin.position])
        : Promise.resolve(),
  ),
  subscribing<ProposalDismissed>(
    'work.settle-dismissed-agent-proposal',
    ['chat.proposal-dismissed'],
    (event) => reactions.agentInbox.decided(event.chatId, [event.position]),
  ),
  subscribing<ProposalsReplaced>(
    'work.settle-replaced-agent-proposals',
    ['chat.proposals-replaced'],
    (event) => reactions.agentInbox.decided(event.chatId, event.positions),
  ),
  subscribing<ChatDeleted>(
    'work.settle-questions-of-deleted-chat',
    ['chat.deleted'],
    (event) => reactions.agentInbox.chatGone(event),
  ),
  subscribing<CeilingReachedIntegrationEvent>(
    'work.tell-team-of-ceiling',
    [CEILING_REACHED],
    (event) => reactions.agentInbox.reachedCeiling(event),
  ),
  subscribing<AgentActiveAgainIntegrationEvent | AgentDeletedIntegrationEvent>(
    'work.settle-ceiling-notice',
    [AGENT_ACTIVE_AGAIN, AGENT_DELETED],
    (event) => reactions.agentInbox.belowCeiling(event),
  ),
  subscribing<AgentDeletedIntegrationEvent>(
    'work.pass-on-tasks-of-deleted-agent',
    [AGENT_DELETED],
    (event) => reactions.leftTasks.passOn(AgentId.of(event.agentId)),
    // Each task is saved on its own, so that runs do not wait for the last one.
    { callsOut: true },
  ),
  subscribing<AgentRestBeganIntegrationEvent>(
    'work.tell-team-of-rest-near-ceiling',
    [AGENT_REST_BEGAN],
    (event) => reactions.agentInbox.restsNearCeiling(event),
  ),
  subscribing<AgentRestEndedIntegrationEvent | AgentDeletedIntegrationEvent>(
    'work.settle-rest-notice',
    [AGENT_REST_ENDED, AGENT_DELETED],
    (event) => reactions.agentInbox.restsNoMore(event),
  ),
  subscribing<TeamCreatedIntegrationEvent>(
    'work.offer-naming-agent',
    [TEAM_CREATED],
    (event) =>
      reactions.agentInbox.offerNaming(
        WorkspaceId.of(event.workspaceId),
        TeamId.of(event.teamId),
      ),
  ),
  subscribing<AgentCreatedIntegrationEvent>(
    'work.settle-naming-agent',
    [AGENT_CREATED],
    (event) => reactions.agentInbox.named(TeamId.of(event.teamId)),
  ),
  subscribing<ChatMessageSent>(
    'work.let-person-go-first',
    ['chat.message-sent'],
    (event) => reactions.agentWakeUps.letPersonGoFirst(event.chatId),
    { callsOut: true },
  ),
  subscribing<ChatRunEnded>(
    'work.keep-agent-words',
    ['chat.run-ended'],
    (event) => reactions.agentWords.on(event),
  ),
  subscribing<RunUsageRecordedIntegrationEvent>(
    'work.renew-full-session',
    [RUN_USAGE_RECORDED],
    (event) => reactions.renewals.onUsage(event),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'work.delete-chats-of-deleted-team',
    [TEAM_DELETED],
    async (event) => {
      await reactions.deletingChats.deleteForTeam(TeamId.of(event.teamId));
      await reactions.artifacts.ofTeam(TeamId.of(event.teamId));
      await reactions.goals.ofTeam(TeamId.of(event.teamId));
    },
    { callsOut: true },
  ),
  subscribing<WorkspaceDeletedIntegrationEvent>(
    'work.delete-notices-of-deleted-workspace',
    [WORKSPACE_DELETED],
    (event) =>
      reactions.notices.deleteForWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'work.delete-notices-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.notices.deleteForTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'work.forget-welcome-of-deleted-team',
    [TEAM_DELETED],
    (event) => reactions.welcoming.forget(TeamId.of(event.teamId)),
  ),
  // A run that hands its task over as done has the checks on its pull requests read from GitHub first.
  reactingToEndings('work.hand-over', reactions.handOver, { callsOut: true }),
  reactingToEndings('work.chat-outcomes', reactions.chatOutcomes),
  reactingToEndings('work.notify-channel', reactions.channel, {
    callsOut: true,
  }),
  subscribing<ChatStarted>(
    'work.notify-channel.started',
    ['chat.started'],
    (event) => reactions.channel.onChatStarted(event),
    { callsOut: true },
  ),
  subscribing<ChatRunAssigned>(
    'work.notify-channel.run-assigned',
    ['chat.run-assigned'],
    (event) => reactions.channel.onChatRunAssigned(event),
    { callsOut: true },
  ),
  subscribing<ChatRunEnded | ChatRunNotStarted>(
    'work.notify-channel.run-ended',
    ['chat.run-ended', 'chat.run-not-started'],
    (event) => reactions.channel.onChatRunEnded(event),
    { callsOut: true },
  ),
  subscribing<ChatRunNotStarted>(
    'work.notify-channel.run-not-started',
    ['chat.run-not-started'],
    (event) => reactions.channel.onRunNotStarted(event),
    { callsOut: true },
  ),
  subscribing<TaskOpened>(
    'work.notify-channel.task-opened',
    ['task.opened'],
    (event) => reactions.channel.onTaskOpened(event),
    { callsOut: true },
  ),
  subscribing<ProposalDismissed>(
    'work.notify-channel.proposal-dismissed',
    ['chat.proposal-dismissed'],
    (event) => reactions.channel.onProposalDismissed(event),
    { callsOut: true },
  ),
  subscribing<TeamCreatedIntegrationEvent>(
    'work.welcome-team',
    [TEAM_CREATED],
    (event) => reactions.welcoming.welcome(newTeam(event)),
  ),
  subscribing<WorkspaceConnectedIntegrationEvent>(
    'work.reconcile-setup-on-connection',
    [WORKSPACE_CONNECTED],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<ProposalAccepted>(
    'work.create-task-from-proposal',
    ['proposal.accepted'],
    (event) => reactions.acceptances.onProposalAccepted(event),
    { callsOut: true },
  ),
  subscribing<TaskNotedForChat>(
    'work.tell-chat-of-task',
    ['task.noted-for-chat'],
    (event) => reactions.chatsOfTasks.on(event),
  ),
  subscribing<TaskEndingReported>(
    'work.tell-chat-of-task-ending',
    ['task.ending-reported'],
    (event) => reactions.chatsOfTaskEndings.on(event),
  ),
  subscribing<TaskEndingReported>(
    'work.notify-channel.task-ending-reported',
    ['task.ending-reported'],
    (event) => reactions.channel.onTaskEnding(event),
    { callsOut: true },
  ),
  subscribing<GoalChanged>(
    'work.show-goal-in-inbox',
    ['goal.changed'],
    (event) => reactions.agentInbox.goalChanged(event),
  ),
  subscribing<GoalChanged>(
    'work.tell-agent-of-goal-decision',
    ['goal.changed'],
    (event) => reactions.goals.onChanged(event),
  ),
  subscribing<TaskEndingReported>(
    'work.tell-agent-of-deleted-goal-task',
    ['task.ending-reported'],
    (event) => reactions.goals.onTaskEnded(event),
  ),
  subscribing<TaskOpened>(
    'work.complete-accepted-proposal',
    ['task.opened'],
    (event) => reactions.acceptances.onTaskOpened(event),
  ),
  subscribing<NoticedTaskEvent>(
    'work.notify-outside-tools',
    NOTICED_TASK_EVENT_KINDS,
    (event) => reactions.outsideTools.on(event),
    { callsOut: true },
  ),
  subscribing<InboxRequestOpened>(
    'work.notify-outside-tools.inbox-request-opened',
    ['inbox-request.opened'],
    (event) => reactions.outsideTools.onInboxRequestOpened(event),
    { callsOut: true },
  ),
  subscribing<NoticeRaised>(
    'work.notify-outside-tools.notice-raised',
    ['notice.raised'],
    (event) => reactions.outsideNotices.on(event),
    { callsOut: true },
  ),
  subscribing<TaskRunAssigned>(
    'work.order-task-run',
    ['task.run-assigned'],
    (event) => reactions.taskRuns.on(event),
    { callsOut: true },
  ),
  subscribing<DispatchOrdered>(
    'work.enqueue-ordered-run',
    ['dispatch.ordered'],
    (event) => reactions.orderedRuns.on(event),
    { callsOut: true },
  ),
  subscribing<DispatchRefused>(
    'work.drop-unordered-task-run',
    ['dispatch.refused'],
    (event) => reactions.unorderedRuns.ofTask(event),
  ),
  subscribing<DispatchRefused>(
    'work.drop-unordered-chat-run',
    ['dispatch.refused'],
    (event) => reactions.unorderedRuns.ofChat(event),
  ),
  subscribing<RunEndedIntegrationEvent>(
    'work.end-dispatch',
    [RUN_ENDED],
    (event) => reactions.dispatchEndings.onRunEnded(event),
  ),
  subscribing<TaskRunDetached>(
    'work.detach-dispatch',
    ['task.run-detached'],
    (event) => reactions.dispatchEndings.onTaskRunDetached(event),
  ),
  subscribing<ChatDeleted>(
    'work.detach-dispatch-of-deleted-chat',
    ['chat.deleted'],
    (event) => reactions.dispatchEndings.onChatDeleted(event),
  ),
  subscribing<TaskRunDetached>(
    'work.cancel-detached-run',
    ['task.run-detached'],
    (event) => reactions.detachedRuns.on(event),
  ),
  subscribing<TaskMarked>(
    'work.release-marks-taken-by-another-task',
    ['task.marked'],
    (event) => reactions.takenMarks.on(event),
    { callsOut: true },
  ),
  subscribing<PullRequestUpdatedIntegrationEvent>(
    'work.track-pull-request-from-task-branch',
    [PULL_REQUEST_UPDATED],
    (event) =>
      reactions.taskPullRequests.updated(
        WorkspaceId.of(event.workspaceId),
        {
          url: PullRequestUrl.of(event.pullRequest),
          open: event.state === 'open',
        },
        event.branch,
      ),
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'work.close-task-pull-request',
    [PULL_REQUEST_CLOSED],
    (event) =>
      reactions.taskPullRequests.closed(
        WorkspaceId.of(event.workspaceId),
        PullRequestUrl.of(event.pullRequest),
        nonEmpty(event.closedAt) ? new Date(event.closedAt) : null,
        event.merged,
        nonEmpty(event.stateAt) ? new Date(event.stateAt) : null,
      ),
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'work.retarget-stacked-tasks',
    [PULL_REQUEST_CLOSED],
    (event) =>
      reactions.stackedTasks.closed(
        WorkspaceId.of(event.workspaceId),
        PullRequestUrl.of(event.pullRequest),
        Repository.of(event.repository),
        event.merged,
      ),
    { callsOut: true },
  ),
  subscribing<PullRequestReopenedIntegrationEvent>(
    'work.reopen-task-pull-request',
    [PULL_REQUEST_REOPENED],
    (event) =>
      reactions.taskPullRequests.reopened(
        WorkspaceId.of(event.workspaceId),
        PullRequestUrl.of(event.pullRequest),
        orderOf(event),
      ),
  ),
  subscribing<TaskDeleted>(
    'work.delete-inbox-requests-of-deleted-task',
    ['task.deleted'],
    (event) => reactions.taskInboxRequests.on(event),
    { callsOut: true },
  ),
  subscribing<TaskDeleted>(
    'work.delete-proposals-of-deleted-task',
    ['task.deleted'],
    (event) => reactions.deletedTaskProposals.on(event),
  ),
  subscribing<TaskProposalsChanged>(
    'work.ask-about-task-proposals',
    [
      'task.proposed-by-run',
      'task.proposals-replaced',
      'task.proposal-dismissed',
      'task.proposal-restored',
      'task.proposal-became-task',
      'task.proposal-acceptance-failed',
    ],
    (event) => reactions.taskProposals.on(event),
  ),
  subscribing<TaskDeleted>(
    'work.delete-draft-of-deleted-task',
    ['task.deleted'],
    (event) => reactions.taskDraft.on(event),
  ),
  subscribing<WorkspaceMemberAccessEndedIntegrationEvent>(
    'work.release-tasks-held-by-suspended-member',
    [WORKSPACE_MEMBER_ACCESS_ENDED],
    (event) =>
      reactions.suspendedHolds.of({
        workspaceId: WorkspaceId.of(event.workspaceId),
        userId: UserId.of(event.userId),
      }),
    { callsOut: true },
  ),
  subscribing<TaskCompleted>(
    'work.start-tasks-blocked-by-completed-task',
    ['task.completed'],
    (event) => reactions.blockedTasks.onCompleted(event),
    { callsOut: true },
  ),
  subscribing<TaskDeleted>(
    'work.release-tasks-blocked-by-deleted-task',
    ['task.deleted'],
    (event) => reactions.blockedTasks.onDeleted(event),
    { callsOut: true },
  ),
  subscribing<TaskFinished | TaskPullRequestClosed>(
    'work.look-back-at-finished-task',
    ['task.finished', 'task.pull-request-closed'],
    (event) => reactions.lookBack.onFinishedOrMerged(event),
    { callsOut: true },
  ),
  subscribing<TaskFinished | TaskReopened>(
    'work.retire-sandbox-of-finished-task',
    ['task.finished', 'task.reopened'],
    (event) => reactions.taskSandbox.onFinishedOrReopened(event),
  ),
  subscribing<TaskDeleted>(
    'work.retire-sandbox-of-deleted-task',
    ['task.deleted'],
    (event) => reactions.taskSandbox.onDeleted(event),
  ),
  subscribing<
    ChatResolved | ChatReopened | ChatRunEnded | ChatRunNotStarted | ChatDeleted
  >(
    'work.retire-sandbox-of-resolved-chat',
    [
      'chat.resolved',
      'chat.reopened',
      'chat.run-ended',
      'chat.run-not-started',
      'chat.deleted',
    ],
    (event) => reactions.chatSandbox.on(event),
  ),
  subscribing<ChatDeleted>(
    'work.cancel-run-of-deleted-chat',
    ['chat.deleted'],
    (event) => reactions.detachedRuns.onChatDeleted(event),
  ),
  subscribing<ChatRunAssigned>(
    'work.order-chat-run',
    ['chat.run-assigned'],
    (event) => reactions.chatRuns.on(event),
  ),
  subscribing<RunnerAccessCreatedIntegrationEvent>(
    'work.reconcile-setup-on-runner-access',
    [RUNNER_ACCESS_CREATED],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<RunnerPoolChangedIntegrationEvent>(
    'work.reconcile-setup-on-runner-pool-change',
    [RUNNER_POOL_CHANGED],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<HostBecameReadyIntegrationEvent>(
    'work.reconcile-setup-on-host-ready',
    [HOST_BECAME_READY],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<SecretChangedIntegrationEvent>(
    'work.reconcile-setup-on-secret-change',
    [SECRET_CHANGED],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
  subscribing<ConfigurationChangedAsCodeIntegrationEvent>(
    'work.reconcile-setup-on-configuration-as-code',
    [CONFIGURATION_CHANGED_AS_CODE],
    (event) => reactions.setup.forWorkspace(WorkspaceId.of(event.workspaceId)),
    { callsOut: true },
  ),
];
