import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';

/** One note of a task, by a name that fits in one word. */
export class TaskNoteReference {
  private constructor(
    readonly task: TaskId,
    readonly note: NotePosition,
  ) {}

  static of(task: TaskId, note: NotePosition): TaskNoteReference {
    return new TaskNoteReference(task, note);
  }

  /** Reads what `value` wrote. Null for anything else. */
  static parsed(raw: string): TaskNoteReference | null {
    const at = raw.lastIndexOf(':');
    const digits = raw.slice(at + 1);
    const note = Number(digits);

    return at > 0 && /^\d+$/.test(digits) && Number.isSafeInteger(note)
      ? new TaskNoteReference(
          TaskId.of(raw.slice(0, at)),
          NotePosition.of(note),
        )
      : null;
  }

  get value(): string {
    return `${this.task.value}:${this.note.value}`;
  }

  equals(other: TaskNoteReference): boolean {
    return this.task.equals(other.task) && this.note.equals(other.note);
  }
}
