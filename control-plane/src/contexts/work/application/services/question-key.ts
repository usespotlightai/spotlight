import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

const ASKED = 'task-asked:';

const SECOND = ':2';

// The reference of a question ends with one number. A second try has another one behind it.
const SECOND_TRY = /^(.+:\d+):2$/;

export const keyOf = (task: TaskId, ask: NotePosition): string =>
  `${ASKED}${TaskQuestion.of(task, ask).reference}`;

/** The agent is asked the same question once more, so this is another occurrence. */
export const secondKeyOf = (task: TaskId, ask: NotePosition): string =>
  `${keyOf(task, ask)}${SECOND}`;

export const isSecondTry = (key = ''): boolean =>
  key.startsWith(ASKED) && SECOND_TRY.test(key.slice(ASKED.length));

const VIEWED = 'view-asked:';

/** What people decide on, and the agent only says what it thinks of. */
export const viewKeyOf = (task: TaskId, ask: NotePosition): string =>
  `${VIEWED}${TaskQuestion.of(task, ask).reference}`;

export const viewIn = (key = ''): TaskQuestion | null =>
  key.startsWith(VIEWED) ? TaskQuestion.parsed(key.slice(VIEWED.length)) : null;

/** The question that woke the agent, at the first or the second try. */
export const questionIn = (key = ''): TaskQuestion | null =>
  key.startsWith(ASKED)
    ? TaskQuestion.parsed(key.slice(ASKED.length).replace(SECOND_TRY, '$1'))
    : null;
