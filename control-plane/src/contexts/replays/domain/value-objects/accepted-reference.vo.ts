import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class AcceptedReference {
  private constructor(
    readonly run: RunId,
    readonly stacks: readonly string[],
  ) {}

  static of(input: {
    run: RunId;
    stacks: readonly string[];
  }): AcceptedReference {
    return new AcceptedReference(input.run, [...new Set(input.stacks)]);
  }

  /**
   * Whether `fresh` should replace this pin: one pinned with no stacks (before
   * a run's own stacks counted) holds less than a reference that has some,
   * whichever accepted run that names.
   */
  isOutdatedBy(fresh: AcceptedReference): boolean {
    return this.stacks.length === 0 && fresh.stacks.length > 0;
  }

  equals(other: AcceptedReference): boolean {
    return (
      this.run.equals(other.run) &&
      this.stacks.length === other.stacks.length &&
      this.stacks.every((each, at) => each === other.stacks[at])
    );
  }
}
