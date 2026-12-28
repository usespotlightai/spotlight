import { AGENT_MOODS, type AgentMood } from '@work/domain/services/agent-mood';

export const AGENT_MOOD_NAMES = AGENT_MOODS;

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
  readonly waitsFor: AgentWaitsForDto | null;
  readonly unread: boolean;
}
