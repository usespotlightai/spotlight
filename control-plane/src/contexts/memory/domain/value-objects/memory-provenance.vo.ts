import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const MAX_CITED = 20;

const cited = (raw: readonly number[], what: string): number[] => {
  const unique = [...new Set(raw)].sort((a, b) => a - b);

  if (
    unique.length > MAX_CITED ||
    unique.some((each) => !Number.isInteger(each) || each < 0)
  ) {
    throw new InvalidMemoryError(`cites at most ${MAX_CITED} ${what}`);
  }

  return unique;
};

export class MemoryProvenance {
  private constructor(
    readonly taskId: TaskId,
    readonly runId: RunId,
    readonly steps: readonly number[],
    readonly notes: readonly number[],
    // An agent learned it from one answer of a person, in its chat.
    readonly fromAnswer: boolean,
  ) {}

  static of(input: {
    taskId: TaskId;
    runId: RunId;
    steps: readonly number[];
    notes: readonly number[];
    fromAnswer?: boolean;
  }): MemoryProvenance {
    const fromAnswer = input.fromAnswer ?? false;
    const steps = cited(input.steps, 'steps of the run that proposed it');
    const notes = cited(input.notes, 'notes of its task');

    if (steps.length === 0 && notes.length === 0) {
      throw new InvalidMemoryError(
        'cites at least one step of its run or note of its task',
      );
    }

    if (fromAnswer && (steps.length > 0 || notes.length !== 1)) {
      throw new InvalidMemoryError(
        'cites only the answer that an agent learned it from',
      );
    }

    return new MemoryProvenance(
      input.taskId,
      input.runId,
      steps,
      notes,
      fromAnswer,
    );
  }

  equals(other: MemoryProvenance): boolean {
    return (
      this.taskId.equals(other.taskId) &&
      this.runId.equals(other.runId) &&
      this.steps.join() === other.steps.join() &&
      this.notes.join() === other.notes.join() &&
      this.fromAnswer === other.fromAnswer
    );
  }
}
