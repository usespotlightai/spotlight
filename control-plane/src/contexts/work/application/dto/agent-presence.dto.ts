import type { AgentMood } from '@work/domain/services/agent-mood';

export const WAITS_FOR_KINDS = ['you', 'person', 'team'] as const;

export interface AgentWaitsForDto {
  readonly kind: (typeof WAITS_FOR_KINDS)[number];
  // Only for a person other than the caller.
  readonly name: string | null;
}

export interface AgentPresenceDto {
  readonly agentId: string;
  readonly mainChatId: string | null;
  readonly mood: AgentMood;
  readonly doing: string | null;
  // The thread that it works in, if any. It says whose, not what they wrote.
  readonly inThread: AgentWaitsForDto | null;
  readonly waitsFor: AgentWaitsForDto | null;
  readonly unread: boolean;
}
