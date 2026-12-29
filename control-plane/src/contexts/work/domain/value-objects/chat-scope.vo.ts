import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export const CHAT_SCOPES = ['private', 'main', 'thread'] as const;

export type ChatScopeKind = (typeof CHAT_SCOPES)[number];

// Whose chat it is. A private chat is one person's. An agent's main chat and its threads are its team's.
export class ChatScope {
  private constructor(
    readonly kind: ChatScopeKind,
    // The named agent in the chat. Null for a chat with the team's unnamed agent.
    readonly agent: AgentId | null,
    // The message of the main chat that a person started the thread from.
    readonly startedFrom: MessagePosition | null = null,
  ) {}

  static private(agent: AgentId | null = null): ChatScope {
    return new ChatScope('private', agent);
  }

  static main(agent: AgentId): ChatScope {
    return new ChatScope('main', agent);
  }

  static thread(
    agent: AgentId,
    startedFrom: MessagePosition | null = null,
  ): ChatScope {
    return new ChatScope('thread', agent, startedFrom);
  }

  static rehydrate(
    kind: ChatScopeKind,
    agent: AgentId | null,
    startedFrom: MessagePosition | null = null,
  ): ChatScope {
    if (kind !== 'private' && agent === null) {
      throw new InconsistentStateError('chat scope', 'is shared by no agent');
    }

    if (kind !== 'thread' && startedFrom !== null) {
      throw new InconsistentStateError(
        'chat scope',
        'starts from a message but is no thread',
      );
    }

    return new ChatScope(kind, agent, startedFrom);
  }

  get isShared(): boolean {
    return this.kind !== 'private';
  }

  get isMain(): boolean {
    return this.kind === 'main';
  }

  // A thread that a person started continues the main chat, for the same people. A thread of another service can have
  // people from outside the team in it.
  get continuesMain(): boolean {
    return this.kind === 'thread' && this.startedFrom !== null;
  }

  // Only people of the team are in it.
  get staysInTeam(): boolean {
    return this.kind !== 'thread' || this.continuesMain;
  }

  // Whether its agent says here how the tasks go that came from it. A thread of another service hears of them from its
  // channel, and what is in the main chat needs no place of its own.
  get hearsOfItsTasks(): boolean {
    return this.kind === 'private' || this.continuesMain;
  }

  equals(other: ChatScope): boolean {
    return (
      this.kind === other.kind &&
      (this.agent === null
        ? other.agent === null
        : other.agent !== null && this.agent.equals(other.agent)) &&
      (this.startedFrom === null
        ? other.startedFrom === null
        : other.startedFrom !== null &&
          this.startedFrom.equals(other.startedFrom))
    );
  }
}
