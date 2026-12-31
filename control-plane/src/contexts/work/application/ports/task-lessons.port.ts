import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { RunLocation } from '@work/application/ports/work-run-lookup.port';
import type { LessonRefusal } from '@work/domain/value-objects/lesson-refusal';

export const TASK_LESSONS = Symbol('TASK_LESSONS');

export type TaskLesson =
  | {
      readonly kind: 'taught';
      readonly taskId: TaskId;
      readonly workspaceId: WorkspaceId;
      // The position of the note on its task.
      readonly note: number;
      // Where the task was when the person wrote it.
      readonly at: RunLocation;
    }
  | { readonly kind: 'refused'; readonly why: LessonRefusal };

export interface TaskLessonsPort {
  // What a person taught the agent of this run on a task, by the reference that the agent got with it. Null for a task or
  // a note that the run's team does not have.
  taughtTo(runId: RunId, reference: string): Promise<TaskLesson | null>;
}
