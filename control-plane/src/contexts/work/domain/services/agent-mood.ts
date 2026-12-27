import type { Progress } from '@work/domain/value-objects/progress';

export const AGENT_MOODS = [
  'idle',
  'thinking',
  'working',
  'waiting',
  'stuck',
  'merged',
  'asleep',
] as const;

export type AgentMood = (typeof AGENT_MOODS)[number];

// How long an agent is glad about a merge.
export const GLAD_FOR_MS = 10 * 60_000;

// How long a failed run shows.
export const STUCK_FOR_MS = 24 * 60 * 60_000;

export interface AgentMoodFacts {
  // What its runs in the chats with its team do.
  readonly runs: readonly Progress[];
  readonly asksSomebody: boolean;
  readonly active: boolean;
  readonly failedAt: Date | null;
  readonly mergedAt: Date | null;
}

const within = (at: Date | null, length: number, now: Date): boolean =>
  at !== null && now.getTime() - at.getTime() < length;

// The same for everybody who sees the agent, so it says nothing of the private chats.
export const agentMood = (facts: AgentMoodFacts, now: Date): AgentMood => {
  if (facts.runs.some((each) => each !== 'queued')) {
    return 'working';
  }

  if (facts.runs.length > 0) {
    return 'thinking';
  }

  if (facts.asksSomebody) {
    return 'waiting';
  }

  if (within(facts.failedAt, STUCK_FOR_MS, now)) {
    return 'stuck';
  }

  if (!facts.active) {
    return 'asleep';
  }

  return within(facts.mergedAt, GLAD_FOR_MS, now) ? 'merged' : 'idle';
};
