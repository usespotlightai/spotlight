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

  // Outdated when pinned with no stacks and a fresh one has some, or when pinned to the entry's own run and its station has since kept a later run's work: the first run was sent back after the pin, and its own work is no reference for itself (R11-P1-88).
  isOutdatedBy(fresh: AcceptedReference, original: RunId): boolean {
    return (
      (this.stacks.length === 0 && fresh.stacks.length > 0) ||
      (this.run.equals(original) && !fresh.run.equals(original))
    );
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
