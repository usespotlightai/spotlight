import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class AcceptedReference {
  private constructor(
    readonly run: RunId,
    readonly stacks: readonly string[],
    // What the judge asks of replays compared with it; null where Spotlight has not resolved it since it began keeping it.
    readonly question: ReferenceQuestion | null,
  ) {}

  static of(input: {
    run: RunId;
    stacks: readonly string[];
    question?: ReferenceQuestion | null;
  }): AcceptedReference {
    return new AcceptedReference(
      input.run,
      [...new Set(input.stacks)],
      input.question ?? null,
    );
  }

  isOutdatedBy(fresh: AcceptedReference): boolean {
    return this.stacks.length === 0 && fresh.stacks.length > 0;
  }

  // Whether it compares with the work of this run itself.
  isOwnWorkOf(run: RunId): boolean {
    return this.run.equals(run);
  }

  // The same reference, with the question a fresh resolution of it found.
  askedAs(fresh: AcceptedReference): AcceptedReference {
    return this.equals(fresh) &&
      fresh.question !== null &&
      this.question !== fresh.question
      ? new AcceptedReference(this.run, this.stacks, fresh.question)
      : this;
  }

  equals(other: AcceptedReference): boolean {
    return (
      this.run.equals(other.run) &&
      this.stacks.length === other.stacks.length &&
      this.stacks.every((each, at) => each === other.stacks[at])
    );
  }
}
