import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { describe, expect, it } from 'vitest';

describe('TaskQuestion', () => {
  it.each(['task_1', '0f8f:2a', 'a:b'])(
    'is read again from its reference, also for task %s',
    (task) => {
      const question = TaskQuestion.of(TaskId.of(task), NotePosition.of(12));
      const again = TaskQuestion.parsed(question.reference);

      expect(again?.equals(question)).toBe(true);
      expect(
        again?.equals(TaskQuestion.of(TaskId.of(task), NotePosition.of(1))),
      ).toBe(false);
    },
  );

  it.each([
    '',
    'task_1',
    'task_1:',
    ':3',
    'task_1:-1',
    'task_1:x',
    'task_1:1.5',
    `task_1:${'9'.repeat(400)}`,
  ])('reads no question from "%s"', (reference) => {
    expect(TaskQuestion.parsed(reference)).toBeNull();
  });
});
