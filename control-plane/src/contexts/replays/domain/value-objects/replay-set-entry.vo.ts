import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class ReplaySetEntry {
  private constructor(
    readonly runId: RunId,
    readonly taskId: TaskId,
    readonly endedAt: Date,
    readonly addedAt: Date,
    readonly reference: AcceptedReference,
  ) {}

  static of(input: {
    runId: RunId;
    taskId: TaskId;
    endedAt: Date;
    addedAt: Date;
    reference: AcceptedReference;
  }): ReplaySetEntry {
    return new ReplaySetEntry(
      input.runId,
      input.taskId,
      input.endedAt,
      input.addedAt,
      input.reference,
    );
  }

  // The entry with the question a fresh resolution of its reference found.
  askedAs(fresh: AcceptedReference | undefined): ReplaySetEntry {
    const reference = fresh ? this.reference.askedAs(fresh) : this.reference;

    return reference === this.reference
      ? this
      : new ReplaySetEntry(
          this.runId,
          this.taskId,
          this.endedAt,
          this.addedAt,
          reference,
        );
  }

  equals(other: ReplaySetEntry): boolean {
    return (
      this.runId.equals(other.runId) &&
      this.taskId.equals(other.taskId) &&
      this.endedAt.getTime() === other.endedAt.getTime() &&
      this.addedAt.getTime() === other.addedAt.getTime() &&
      this.reference.equals(other.reference)
    );
  }
}
