import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export const CHAT_REPOSITORY = Symbol('CHAT_REPOSITORY');

export interface ChatRepository {
  add(chat: Chat): Promise<void>;

  save(chat: Chat): Promise<void>;

  remove(chat: Chat): Promise<void>;

  find(id: ChatId): Promise<Chat | null>;

  // Keeps the chat as it is until the transaction ends. Others can read it.
  findUnchanging(id: ChatId): Promise<Chat | null>;

  // Keeps others from changing or keeping the chat until the transaction ends.
  findToChange(id: ChatId): Promise<Chat | null>;

  ofTeam(teamId: TeamId): Promise<Chat[]>;

  // Keeps it for this transaction.
  mainOf(agentId: AgentId): Promise<Chat | null>;

  // The thread that a person started from the message of the main chat. Keeps it for this transaction.
  threadFrom(agentId: AgentId, position: MessagePosition): Promise<Chat | null>;

  idsOfAgent(agentId: AgentId): Promise<readonly ChatId[]>;

  // The threads and private chats of an agent that it was to wake up in and could not, oldest first.
  idsOwedWakeUpBy(agentId: AgentId): Promise<readonly ChatId[]>;

  // The idle chats with an agent whose large session last worked before then. Oldest first.
  // After: the last one of the page before.
  quietSince(
    at: Date,
    limit: number,
    after: ChatId | null,
  ): Promise<readonly ChatId[]>;

  // Oldest first. Keeps them for this transaction. Each agent in a thread of another service has its own.
  allByCorrelation(
    workspaceId: WorkspaceId,
    correlationKeys: CorrelationKeys,
  ): Promise<readonly Chat[]>;
}
