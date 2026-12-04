import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type {
  HistoryNote,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import type { TaskRunOutputsPort } from '@work/application/ports/task-run-outputs.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task_1');
const AT = new Date('2026-12-03T00:30:00.000Z');

const noteOf = (over: Partial<HistoryNote>): HistoryNote => ({
  position: 3,
  kind: 'message',
  form: 'words',
  voice: 'person',
  author: UserId.of('user_1'),
  text: 'Write it as the glossary says: run, not job',
  at: AT,
  movedBy: null,
  ...over,
});

const work = (note: HistoryNote) =>
  new Work(
    partial<TaskHistoryPort>({ note: async () => note }),
    partial<WorkTaskLookupPort>({}),
    partial<FiledTasksPort>({}),
    partial<TaskRunOutputsPort>({}),
  );

describe('Work, the notes maintenance reads as corrections', () => {
  it('reads a person’s message, and their answer in words to what an agent asked (R8-7)', async () => {
    for (const kind of ['message', 'answered']) {
      expect(await work(noteOf({ kind })).message(TASK, 3)).toEqual({
        position: 3,
        voice: 'person',
        author: UserId.of('user_1'),
        text: 'Write it as the glossary says: run, not job',
        at: AT,
      });
    }
  });

  it('leaves out a decision on an approval, and notes of other kinds', async () => {
    expect(
      await work(noteOf({ kind: 'answered', form: 'decision' })).message(
        TASK,
        3,
      ),
    ).toBeNull();
    expect(await work(noteOf({ kind: 'passed' })).message(TASK, 3)).toBeNull();
  });

  it('reads a send-back’s reason as said by the person who moved the task (DOP-31)', async () => {
    const moved = noteOf({
      kind: 'passed',
      voice: 'station',
      author: null,
      text: 'Moved to Implementation. The person who moved it gave this reason:\n\nUpdate the RUNBOOK',
      movedBy: { who: UserId.of('user_1'), why: ' Update the RUNBOOK ' },
    });

    expect(await work(moved).saidWith(TASK, 3)).toEqual({
      position: 3,
      voice: 'person',
      author: UserId.of('user_1'),
      text: 'Update the RUNBOOK',
      at: AT,
    });
    expect(
      await work({
        ...moved,
        movedBy: { who: UserId.of('user_1'), why: null },
      }).saidWith(TASK, 3),
    ).toBeNull();
    expect(
      await work({ ...moved, movedBy: null }).saidWith(TASK, 3),
    ).toBeNull();
  });

  it('reads a person’s own words with an action, whatever their kind', async () => {
    expect(await work(noteOf({ kind: 'passed' })).saidWith(TASK, 3)).toEqual(
      expect.objectContaining({
        author: UserId.of('user_1'),
        text: 'Write it as the glossary says: run, not job',
      }),
    );
  });
});
