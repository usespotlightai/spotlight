import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

export const FIRST_RESPONSE_MINUTES = 15;

export const FIRST_RESPONSE_MS = FIRST_RESPONSE_MINUTES * 60 * 1000;

// The agent that gets a task's question before people do, and until when.
export class FirstResponder {
  private constructor(
    readonly agent: SpeakingAgent,
    readonly until: Date,
  ) {}

  static askedAt(agent: SpeakingAgent, at: Date): FirstResponder {
    return new FirstResponder(agent, new Date(+at + FIRST_RESPONSE_MS));
  }

  static of(agent: SpeakingAgent, until: Date): FirstResponder {
    return new FirstResponder(agent, until);
  }

  is(agent: AgentId): boolean {
    return this.agent.id.equals(agent);
  }

  // By the time of the answer, whenever the timer runs.
  isOver(at: Date): boolean {
    return +at >= +this.until;
  }

  // It has what is left of the time, and no more than its own turn, where the question went to it first.
  followedBy(agent: SpeakingAgent, own: Date | null): FirstResponder {
    return new FirstResponder(
      agent,
      own && +own < +this.until ? own : this.until,
    );
  }

  equals(other: FirstResponder): boolean {
    return this.agent.equals(other.agent) && +this.until === +other.until;
  }
}
