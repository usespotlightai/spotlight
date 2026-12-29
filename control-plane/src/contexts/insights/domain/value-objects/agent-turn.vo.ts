import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const same = (one: Date | null, other: Date | null): boolean =>
  one?.getTime() === other?.getTime();

const earlier = (one: Date | null, other: Date | null): Date | null =>
  one && other ? (one <= other ? one : other) : (one ?? other);

// When people got a question. A person can also take it while an agent has it. Then nobody waited for that person.
export interface PeoplesTurn {
  readonly from: Date;
  readonly taken: boolean;
}

export interface AgentTurnFacts {
  readonly askedAt: Date;
  // Whether an agent had the question before people.
  readonly agentFirst?: boolean;
  readonly leftAt?: Date | null;
  readonly takenAt?: Date | null;
  readonly answeredAt?: Date | null;
  readonly correctedAt?: Date | null;
  // The run that asks people, once they get the question. Null when no run does.
  readonly runId?: RunId | null;
}

// What agents of the team did with one question of a task. Its facts arrive one by one, in any order.
export class AgentTurn {
  private constructor(
    readonly askedAt: Date,
    readonly agentFirst: boolean,
    readonly leftAt: Date | null,
    readonly takenAt: Date | null,
    readonly answeredAt: Date | null,
    readonly correctedAt: Date | null,
    readonly runId: RunId | null,
  ) {}

  static of(facts: AgentTurnFacts): AgentTurn {
    return new AgentTurn(
      facts.askedAt,
      facts.agentFirst ?? false,
      facts.leftAt ?? null,
      facts.takenAt ?? null,
      facts.answeredAt ?? null,
      facts.correctedAt ?? null,
      facts.runId ?? null,
    );
  }

  // Null while an agent has the question, and when one answered it before people got it.
  get peoples(): PeoplesTurn | null {
    if (!this.agentFirst) {
      return { from: this.askedAt, taken: false };
    }

    const from = earlier(this.leftAt, this.takenAt);

    return from && { from, taken: from !== this.leftAt };
  }

  // The run whose question an agent had first and people got after all.
  get runThatReachedPeople(): RunId | null {
    return this.agentFirst && this.peoples ? this.runId : null;
  }

  isOf(askedAt: Date): boolean {
    return same(this.askedAt, askedAt);
  }

  with(other: AgentTurn): AgentTurn {
    return new AgentTurn(
      this.askedAt,
      this.agentFirst || other.agentFirst,
      earlier(this.leftAt, other.leftAt),
      earlier(this.takenAt, other.takenAt),
      earlier(this.answeredAt, other.answeredAt),
      earlier(this.correctedAt, other.correctedAt),
      this.runId ?? other.runId,
    );
  }

  equals(other: AgentTurn): boolean {
    return (
      this.isOf(other.askedAt) &&
      this.agentFirst === other.agentFirst &&
      same(this.leftAt, other.leftAt) &&
      same(this.takenAt, other.takenAt) &&
      same(this.answeredAt, other.answeredAt) &&
      same(this.correctedAt, other.correctedAt) &&
      this.runId?.value === other.runId?.value
    );
  }
}
