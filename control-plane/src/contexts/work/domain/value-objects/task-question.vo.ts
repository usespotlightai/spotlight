import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteReference } from '@work/domain/value-objects/task-note-reference.vo';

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
    const named = TaskNoteReference.parsed(reference);

    return named && new TaskQuestion(named.task, named.note);
  }

  get reference(): string {
    return TaskNoteReference.of(this.task, this.ask).value;
  }

  equals(other: TaskQuestion): boolean {
    return this.task.equals(other.task) && this.ask.equals(other.ask);
  }
}
