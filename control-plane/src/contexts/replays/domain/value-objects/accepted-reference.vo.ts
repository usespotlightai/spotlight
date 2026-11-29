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

  equals(other: AcceptedReference): boolean {
    return (
      this.run.equals(other.run) &&
      this.stacks.length === other.stacks.length &&
      this.stacks.every((each, at) => each === other.stacks[at])
    );
  }
}
