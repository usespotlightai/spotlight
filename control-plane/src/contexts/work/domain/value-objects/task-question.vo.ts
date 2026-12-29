import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';

/** One question of a task: the note that asks it. */
export class TaskQuestion {
  private constructor(
    readonly task: TaskId,
    readonly ask: NotePosition,
  ) {}

  static of(task: TaskId, ask: NotePosition): TaskQuestion {
    return new TaskQuestion(task, ask);
  }

  /** Reads what `reference` wrote. Null for anything else. */
  static parsed(reference: string): TaskQuestion | null {
    const at = reference.lastIndexOf(':');
    const digits = reference.slice(at + 1);
    const ask = Number(digits);

    return at > 0 && /^\d+$/.test(digits) && Number.isSafeInteger(ask)
      ? new TaskQuestion(
          TaskId.of(reference.slice(0, at)),
          NotePosition.of(ask),
        )
      : null;
  }

  get reference(): string {
    return `${this.task.value}:${this.ask.value}`;
  }

  equals(other: TaskQuestion): boolean {
    return this.task.equals(other.task) && this.ask.equals(other.ask);
  }
}
