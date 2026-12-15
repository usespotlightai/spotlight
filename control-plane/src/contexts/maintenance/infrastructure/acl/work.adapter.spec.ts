import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type {
  HistoryNote,
  OrderingNote,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import type { TaskRunOutputsPort } from '@work/application/ports/task-run-outputs.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task_1');
const IMPLEMENTATION = StationId.of('implementation');
const AT = new Date('2026-12-03T00:30:00.000Z');

const noteOf = (over: Partial<HistoryNote>): HistoryNote => ({
  position: 3,
  kind: 'message',
  form: 'words',
  voice: 'person',
  author: UserId.of('user_1'),
  text: 'Write it as the glossary says: run, not job',
  ownWords: 'Write it as the glossary says: run, not job',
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
        movedTo: null,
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
      movedBy: {
        who: UserId.of('user_1'),
        to: IMPLEMENTATION,
        why: ' Update the RUNBOOK ',
      },
    });

    expect(await work(moved).saidWith(TASK, 3)).toEqual({
      position: 3,
      voice: 'person',
      author: UserId.of('user_1'),
      text: 'Update the RUNBOOK',
      at: AT,
      movedTo: IMPLEMENTATION,
    });
    expect(
      await work({
        ...moved,
        movedBy: { who: UserId.of('user_1'), to: IMPLEMENTATION, why: null },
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

describe('Work, what ordered a run', () => {
  const RUN = RunId.of('run_review');
  const orderedOn = (over: Partial<OrderingNote>): OrderingNote => ({
    runId: RUN,
    position: 3,
    kind: 'message',
    form: 'words',
    voice: 'person',
    stationId: StationId.of('code-review'),
    writtenBy: null,
    ...over,
  });
  const triggerOf = async (note: OrderingNote) =>
    (
      await new Work(
        partial<TaskHistoryPort>({ orderedOn: async () => [note] }),
        partial<WorkTaskLookupPort>({}),
        partial<FiledTasksPort>({}),
        partial<TaskRunOutputsPort>({}),
      ).triggersOf([RUN])
    ).get(RUN.value);

  it('reads a person’s words as what they said, at their note (DOP-70)', async () => {
    expect(await triggerOf(orderedOn({}))).toEqual({
      kind: 'said',
      notePosition: 3,
    });
  });

  it('reads a decision, or what the world wrote, as a request', async () => {
    expect(await triggerOf(orderedOn({ form: 'decision' }))).toEqual({
      kind: 'request',
    });
    expect(await triggerOf(orderedOn({ voice: 'world' }))).toEqual({
      kind: 'request',
    });
  });

  it('reads a station’s pass as the hand-over of the run that wrote it', async () => {
    expect(
      await triggerOf(
        orderedOn({
          kind: 'passed',
          voice: 'station',
          stationId: IMPLEMENTATION,
          writtenBy: RunId.of('run_build'),
        }),
      ),
    ).toEqual({
      kind: 'hand-over',
      runId: RunId.of('run_build'),
      stationId: IMPLEMENTATION,
    });
  });
});

describe('Work, a reviewing station’s note in its own words (R11-P3-59)', () => {
  const NOTICE =
    '**Spotlight could not confirm this note’s checks from the run’s commands.**\n- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.\nRun them again before relying on the note.';
  const review = noteOf({
    kind: 'passed',
    voice: 'station',
    author: null,
    text: `Rebase onto the base branch.\n\n${NOTICE}`,
    ownWords: 'Rebase onto the base branch.',
  });

  it('reads a hand-over note without what Spotlight found under it', async () => {
    const history = partial<TaskHistoryPort>({
      handoverNotes: async () => [{ ...review, runId: RunId.of('run_review') }],
    });
    const adapter = new Work(
      history,
      partial<WorkTaskLookupPort>({}),
      partial<FiledTasksPort>({}),
      partial<TaskRunOutputsPort>({}),
    );

    expect(await adapter.handoverNotes([RunId.of('run_review')])).toEqual([
      {
        runId: RunId.of('run_review'),
        position: 3,
        text: 'Rebase onto the base branch.',
        at: AT,
      },
    ]);
  });

  it('reads the own words of a station’s note at a position, and nothing of a person’s', async () => {
    expect(await work(review).ownWordsAt(TASK, 3)).toBe(
      'Rebase onto the base branch.',
    );
    expect(await work(noteOf({})).ownWordsAt(TASK, 3)).toBeNull();
  });
});
