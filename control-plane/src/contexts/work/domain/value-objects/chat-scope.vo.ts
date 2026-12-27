import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const CHAT_SCOPES = ['private', 'main', 'thread'] as const;

export type ChatScopeKind = (typeof CHAT_SCOPES)[number];

// Whose chat it is. A private chat is one person's. An agent's main chat and its threads are its team's.
export class ChatScope {
  private constructor(
    readonly kind: ChatScopeKind,
    // The named agent in the chat. Null for a chat with the team's unnamed agent.
    readonly agent: AgentId | null,
  ) {}

  static private(agent: AgentId | null = null): ChatScope {
    return new ChatScope('private', agent);
  }

  static main(agent: AgentId): ChatScope {
    return new ChatScope('main', agent);
  }

  static thread(agent: AgentId): ChatScope {
    return new ChatScope('thread', agent);
  }

  static rehydrate(kind: ChatScopeKind, agent: AgentId | null): ChatScope {
    if (kind !== 'private' && agent === null) {
      throw new InconsistentStateError('chat scope', 'is shared by no agent');
    }

    return new ChatScope(kind, agent);
  }

  get isShared(): boolean {
    return this.kind !== 'private';
  }

  get isMain(): boolean {
    return this.kind === 'main';
  }

  equals(other: ChatScope): boolean {
    return (
      this.kind === other.kind &&
      (this.agent === null
        ? other.agent === null
        : other.agent !== null && this.agent.equals(other.agent))
    );
  }
}
