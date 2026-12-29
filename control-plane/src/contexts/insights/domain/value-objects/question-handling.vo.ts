import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const same = (one: Date | null, other: Date | null): boolean =>
  one?.getTime() === other?.getTime();

const earlier = (one: Date | null, other: Date | null): Date | null =>
  one && other ? (one <= other ? one : other) : (one ?? other);

// When people got a question. A person can also take it while an agent has it. Then nobody waited for that person.
export interface ReachedPeople {
  readonly from: Date;
  readonly taken: boolean;
}

export interface QuestionFacts {
  readonly askedAt: Date;
  // Whether an agent had the question before people.
  readonly agentFirst?: boolean;
  readonly leftAt?: Date | null;
  // When a person ended it while an agent had it.
  readonly takenAt?: Date | null;
  readonly answeredAt?: Date | null;
  readonly correctedAt?: Date | null;
  // The run that asks people, once they get the question. Null when no run does.
  readonly runId?: RunId | null;
}

// What became of one question of a task that agents of the team had to do with. Its facts arrive one by one, in any order.
export class QuestionHandling {
  private constructor(
    readonly askedAt: Date,
    readonly agentFirst: boolean,
    readonly leftAt: Date | null,
    readonly takenAt: Date | null,
    readonly answeredAt: Date | null,
    readonly correctedAt: Date | null,
    readonly runId: RunId | null,
  ) {}

  static of(facts: QuestionFacts): QuestionHandling {
    return new QuestionHandling(
      facts.askedAt,
      facts.agentFirst ?? false,
      facts.leftAt ?? null,
      facts.takenAt ?? null,
      facts.answeredAt ?? null,
      facts.correctedAt ?? null,
      facts.runId ?? null,
    );
  }

  // Null while an agent has the question, when one answered it before people got it, and when the line ended it before that. A question that an agent answered first stays the agent's, also when somebody opens it again.
  get peoples(): ReachedPeople | null {
    if (!this.agentFirst) {
      return { from: this.askedAt, taken: false };
    }

    const from = earlier(this.leftAt, this.takenAt);

    if (!from || (this.answeredAt && this.answeredAt < from)) {
      return null;
    }

    return { from, taken: from !== this.leftAt };
  }

  // When its agent left it to people.
  get passedOnAt(): Date | null {
    const { peoples } = this;

    return this.agentFirst && peoples && !peoples.taken ? peoples.from : null;
  }

  // When an agent answered it, if people never got it.
  get answeredBeforePeopleAt(): Date | null {
    return this.peoples ? null : this.answeredAt;
  }

  // The run whose question an agent had first and people got after all.
  get runThatReachedPeople(): RunId | null {
    return this.agentFirst && this.peoples ? this.runId : null;
  }

  isOf(askedAt: Date): boolean {
    return same(this.askedAt, askedAt);
  }

  with(other: QuestionHandling): QuestionHandling {
    return new QuestionHandling(
      this.askedAt,
      this.agentFirst || other.agentFirst,
      earlier(this.leftAt, other.leftAt),
      earlier(this.takenAt, other.takenAt),
      earlier(this.answeredAt, other.answeredAt),
      earlier(this.correctedAt, other.correctedAt),
      this.runId ?? other.runId,
    );
  }

  equals(other: QuestionHandling): boolean {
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
