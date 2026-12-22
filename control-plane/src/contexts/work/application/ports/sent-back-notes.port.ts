import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { SentBackBy } from '@work/application/ports/sent-back-runs.port';

export const SENT_BACK_NOTES = Symbol('SENT_BACK_NOTES');

export interface SentBackNotesPort {
  // Whether the person sent the task back with a message, and not with a move or a comment on a change, which name their run.
  sentByMessage(sentBack: SentBackBy): Promise<boolean>;

  leftANote(taskId: TaskId, run: RunId, before: Date): Promise<boolean>;
}
