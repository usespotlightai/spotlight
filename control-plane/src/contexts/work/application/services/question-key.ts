import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

const ASKED = 'task-asked:';

export const keyOf = (task: TaskId, ask: NotePosition): string =>
  `${ASKED}${TaskQuestion.of(task, ask).reference}`;

export const questionIn = (key = ''): TaskQuestion | null =>
  key.startsWith(ASKED) ? TaskQuestion.parsed(key.slice(ASKED.length)) : null;
