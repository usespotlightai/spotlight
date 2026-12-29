import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

// The agent that a question went to first, and until when it can answer. Once people have the question, its time is over
// for good, whoever gets the question later.
export class FirstTurn {
  private constructor(
    readonly agent: AgentId,
    readonly until: Date,
  ) {}

  static of(agent: AgentId, until: Date): FirstTurn {
    return new FirstTurn(agent, until);
  }

  is(agent: AgentId): boolean {
    return this.agent.equals(agent);
  }

  isOver(at: Date): boolean {
    return +at >= +this.until;
  }

  endedAt(at: Date): FirstTurn {
    return this.isOver(at) ? this : new FirstTurn(this.agent, at);
  }

  equals(other: FirstTurn): boolean {
    return this.is(other.agent) && +this.until === +other.until;
  }
}
