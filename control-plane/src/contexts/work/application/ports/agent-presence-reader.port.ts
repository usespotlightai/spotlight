import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { Progress } from '@work/domain/value-objects/progress';

export const AGENT_PRESENCE_READER = Symbol('AGENT_PRESENCE_READER');

export interface AgentAtWork {
  readonly progress: Progress;
  // What woke it, or what the thread is about. Null for an answer in its main chat.
  readonly about: string | null;
}

export interface AgentAsk {
  // Null when it waits for anyone on the team.
  readonly of: UserId | null;
  readonly name: string | null;
}

// What the chats of an agent with its team tell about it.
export interface AgentPresence {
  readonly mainChatId: string | null;
  readonly unread: boolean;
  // The newest first.
  readonly atWork: readonly AgentAtWork[];
  readonly asks: readonly AgentAsk[];
  readonly failedAt: Date | null;
  readonly mergedAt: Date | null;
}

export interface AgentPresenceReaderPort {
  // By the id of the agent.
  of(
    agents: readonly AgentId[],
    viewer: UserId,
  ): Promise<ReadonlyMap<string, AgentPresence>>;
}
