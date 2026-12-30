import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  isSecondTry,
  keyOf,
  questionIn,
  secondKeyOf,
} from '@work/application/services/question-key';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task_1');

describe('the key of a question', () => {
  it.each([0, 2, 12])(
    'names question %i of a task, at the first and the second try',
    (at) => {
      const ask = NotePosition.of(at);
      const question = TaskQuestion.of(TASK, ask);
      const [first, second] = [keyOf(TASK, ask), secondKeyOf(TASK, ask)];

      expect([first, second]).toEqual([
        `task-asked:task_1:${at}`,
        `task-asked:task_1:${at}:2`,
      ]);
      expect(questionIn(first)?.equals(question)).toBe(true);
      expect(questionIn(second)?.equals(question)).toBe(true);
      expect([first, second].map(isSecondTry)).toEqual([false, true]);
    },
  );

  it.each([undefined, 'routine:routine_1:1:2', 'task-asked:task_1'])(
    'finds none in %s',
    (key) => {
      expect(questionIn(key)).toBeNull();
      expect(isSecondTry(key)).toBe(false);
    },
  );
});
