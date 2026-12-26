import type { Page } from '@shared-kernel/application/dto/page.dto';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { PageRequest } from '@work/application/dto/page.dto';
import type { RunWaitingDto } from '@work/application/dto/run-waiting.dto';
import type { ProposalView } from '@work/application/ports/proposal-view';
import type { ChatPullRequestState } from '@work/application/read-models/chat-pull-request-state';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { Progress } from '@work/domain/value-objects/progress';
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
  readonly harness: string;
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
}

interface ChatAuthorView {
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
}

export interface ChatView extends ChatSummary {
  readonly runId: string | null;
  readonly messages: readonly ChatMessageView[];
}

export interface ChatOwnership {
  readonly startedBy: UserId;
  readonly teamId: TeamId;
}

export interface ChatReaderPort {
  ownershipOf(chatId: ChatId): Promise<ChatOwnership | null>;

  startedByAmong(
    teamId: TeamId,
    userId: UserId,
    chatIds: readonly ChatId[],
  ): Promise<ChatSummary[]>;

  // The chats the person started on the team, latest first: only those whose title holds each word of the search, when there is one.
  startedBy(
    teamId: TeamId,
    userId: UserId,
    page: PageRequest,
    search: SearchWords | null,
  ): Promise<Page<ChatSummary>>;

  read(teamId: TeamId, chatId: ChatId): Promise<ChatView | null>;
}
