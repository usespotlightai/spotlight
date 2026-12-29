import type { Page } from '@shared-kernel/application/dto/page.dto';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AgentWaitsForDto } from '@work/application/dto/agent-presence.dto';
import type { PageRequest } from '@work/application/dto/page.dto';
import type { RunWaitingDto } from '@work/application/dto/run-waiting.dto';
import type { InboxApproval } from '@work/application/ports/inbox-reader.port';
import type { ProposalView } from '@work/application/ports/proposal-view';
import type { ChatPullRequestState } from '@work/application/read-models/chat-pull-request-state';
import type { ChatOwnership } from '@work/domain/services/chat-access';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { RenewalReason } from '@work/domain/value-objects/chat-renewal.vo';
import type { ChatRunPurpose } from '@work/domain/value-objects/chat-run-purpose';
import type { ChatScopeKind } from '@work/domain/value-objects/chat-scope.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { Progress } from '@work/domain/value-objects/progress';
import type { LookSkippedReason } from '@work/domain/value-objects/skipped-look.vo';
import type { TaskEndingState } from '@work/domain/value-objects/task-ending.vo';

export const CHAT_READER = Symbol('CHAT_READER');

interface ChatTargetStationView {
  readonly lineId: string;
  readonly lineKey: string;
  readonly lineName: string;
  readonly stationId: string;
  readonly stationKey: string;
  readonly stationName: string;
}

export interface ChatSummary {
  readonly id: string;
  readonly title: string;
  readonly scope: ChatScopeKind;
  // The named agent in the chat, if any.
  readonly agentId: string | null;
  // The message of the main chat that a person started the thread from.
  readonly startedFrom: number | null;
  // Null until its agent has one.
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly repositories: readonly string[];
  readonly targetStation: ChatTargetStationView | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly progress: Progress | null;
  // Why its queued run waits for a runner, while it is queued.
  readonly waiting: RunWaitingDto | null;
  readonly waitingForYou: boolean;
  // Whether something in it is new to the person who asks.
  readonly unread: boolean;
}

export interface ChatAuthorView {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
}

interface ChatAttachmentView {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

interface ChatTraceView {
  readonly taskId: string;
  readonly title: string;
}

interface ChatPullRequestView {
  readonly taskId: string;
  readonly url: string;
  readonly state: ChatPullRequestState;
  readonly lineName: string | null;
  readonly stationName: string | null;
  readonly stationColor: string | null;
  readonly stationPosition: number | null;
  readonly stationCount: number | null;
}

interface ChatTaskEndingView {
  readonly taskId: string;
  readonly title: string;
  readonly state: TaskEndingState;
  readonly pullRequests: readonly string[];
  readonly reason: string | null;
  readonly station: string | null;
  // The person who completed or deleted it by hand.
  readonly by: ChatAuthorView | null;
}

interface ChatWakeUpView {
  readonly causes: readonly {
    readonly kind: string;
    readonly subject: string;
    readonly late: boolean;
  }[];
  // What it checked, when it found nothing worth saying.
  readonly quiet: string | null;
  // Spotlight ended it, because the agent did not answer in time.
  readonly tookTooLong: boolean;
}

interface ChatRenewalView {
  readonly reason: RenewalReason;
  readonly summary: string;
}

interface ChatSkippedLookView {
  readonly because: LookSkippedReason;
  readonly tasks: readonly {
    readonly id: string;
    readonly title: string;
  }[];
}

interface ChatApprovalView extends InboxApproval {
  readonly decidedBy: ChatAuthorView | null;
  readonly reason: string | null;
}

interface ChatMessageView {
  readonly position: number;
  readonly kind: string;
  readonly body: string;
  readonly at: string;
  readonly author: ChatAuthorView | null;
  readonly runId: string | null;
  readonly takenUpBy: string | null;
  readonly attachments: readonly ChatAttachmentView[];
  readonly traces: readonly ChatTraceView[];
  readonly proposal: ProposalView | null;
  readonly pullRequest: ChatPullRequestView | null;
  readonly taskEnding: ChatTaskEndingView | null;
  readonly wakeUp: ChatWakeUpView | null;
  readonly renewal: ChatRenewalView | null;
  // The completed tasks that the agent did not look at, and why.
  readonly skippedLook: ChatSkippedLookView | null;
  // The call that waits for a person, or what they decided.
  readonly approval: ChatApprovalView | null;
  // Whom an open proposal or approval waits for. Null where nobody was asked.
  readonly waitsFor: AgentWaitsForDto | null;
}

export interface ChatView extends ChatSummary {
  readonly runId: string | null;
  // Why the run in progress runs.
  readonly runPurpose: ChatRunPurpose | null;
  readonly messages: readonly ChatMessageView[];
}

export interface OwnedChat extends ChatOwnership {
  readonly teamId: TeamId;
}

export interface ChatsWithAgent {
  readonly agentId: AgentId;
  // Whether chats that name no agent count as its own.
  readonly unnamedToo: boolean;
}

export interface ChatReaderPort {
  ownershipOf(chatId: ChatId): Promise<OwnedChat | null>;

  startedByAmong(
    teamId: TeamId,
    userId: UserId,
    chatIds: readonly ChatId[],
  ): Promise<ChatSummary[]>;

  // The private chats the person started on the team, latest first: only those whose title holds each word of the search,
  // when there is one.
  startedBy(
    teamId: TeamId,
    userId: UserId,
    page: PageRequest,
    search: SearchWords | null,
    withAgent?: ChatsWithAgent | null,
  ): Promise<Page<ChatSummary>>;

  mainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null>;

  // The threads in which the agent weighs a question of a task.
  questionThreadsOf(
    teamId: TeamId,
    agentId: AgentId,
  ): Promise<readonly ChatId[]>;

  // The runs that go on now, or wait to start, in the main chat and in the threads that stand in for it.
  runsForMain(teamId: TeamId, agentId: AgentId): Promise<readonly RunId[]>;

  // The threads of the agent with its team, latest first.
  threadsOf(
    teamId: TeamId,
    agentId: AgentId,
    viewer: UserId,
    page: PageRequest,
  ): Promise<Page<ChatSummary>>;

  // What a message of the agent's main chat says, and who wrote it.
  mainMessage(
    agentId: AgentId,
    position: MessagePosition,
  ): Promise<{ readonly author: string | null; readonly body: string } | null>;

  // As the viewer sees it: what waits for one person does not wait for another.
  read(
    teamId: TeamId,
    chatId: ChatId,
    viewer: UserId,
  ): Promise<ChatView | null>;
}
