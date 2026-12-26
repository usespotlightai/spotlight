import { describe, expect, it } from 'vitest';

import type {
  LineResponseDto,
  LinkedTaskResponseDto,
  StationResponseDto,
  TaskResponseDto,
} from '@/lib/api';
import {
  addedTask,
  basedOn,
  draftedTask,
  fallsWith,
  mayWait,
  type TaskWrite,
  taskWithWrites,
  waitsFor,
  withWrites,
} from '@/lib/task-writes';
import { partial } from '@/test/partial';

const station = (
  id: string,
  kind: StationResponseDto['kind'],
  harness: string | null = null,
) => partial<StationResponseDto>({ id, kind, harness });

const LINE = partial<LineResponseDto>({
  id: 'line_1',
  stations: [
    station('backlog', 'backlog'),
    station('checks', 'work'),
    station('build', 'work', 'claude-code'),
    station('done', 'completed'),
  ],
});

const drafted = (id: string, stationId = 'backlog') =>
  draftedTask({
    id,
    line: LINE,
    stationId,
    task: { title: id, description: '', attachments: [] },
    by: { id: 'ada', name: 'Ada', image: null },
    now: new Date('2026-01-02T03:04:05Z'),
  });

const of = (taskId: string) => ({ id: `w_${taskId}`, teamId: 't', taskId });

const move = (
  taskId: string,
  stationId: string,
  revision = 0,
): TaskWrite & { kind: 'move' } => ({
  ...of(taskId),
  kind: 'move',
  lineId: 'line_1',
  revision,
  stationId,
  afterTaskId: null,
});

const add = (taskId: string, stationId = 'backlog'): TaskWrite => ({
  ...of(taskId),
  kind: 'add',
  lineId: 'line_1',
  task: drafted(taskId, stationId),
  attachments: [],
});

const remove = (taskId: string): TaskWrite => ({
  ...of(taskId),
  kind: 'delete',
});

const assign = (taskId: string): TaskWrite => ({
  ...of(taskId),
  kind: 'assign',
  was: null,
  assignee: null,
});

const block = (taskId: string): TaskWrite => ({
  ...of(taskId),
  kind: 'block',
  was: [],
  blockedBy: [{ id: 'z', title: 'Z', teamId: 't', station: null }],
});

const placesOf = (tasks: readonly TaskResponseDto[]) =>
  tasks.map((each) => [each.id, each.stationId]);

describe('unconfirmed writes over the board', () => {
  const board = [drafted('a'), drafted('b')];

  it('are applied in the order they were made', () => {
    expect(
      placesOf(
        withWrites(board, [
          add('c'),
          move('c', 'checks'),
          move('a', 'done'),
          remove('b'),
        ]),
      ),
    ).toEqual([
      ['c', 'checks'],
      ['a', 'done'],
    ]);
  });

  it('change nothing more once the board already holds them', () => {
    const writes = [add('c'), move('c', 'checks'), assign('a'), block('b')];
    const once = withWrites(board, writes);

    expect(withWrites(once, writes)).toEqual(once);
    expect(board).toEqual([drafted('a'), drafted('b')]);
  });

  it('show on the page of the task too, also for a task the server does not have yet', () => {
    const writes = [assign('a'), add('c'), move('c', 'checks'), remove('a')];

    expect(taskWithWrites(drafted('a'), writes).assignee).toBeNull();
    expect(addedTask(writes, 'c')?.stationId).toBe('checks');
    expect(addedTask(writes, 'a')).toBeUndefined();
  });
});

describe('a write after another on the same task', () => {
  it('takes the revision that the confirmed move led to', () => {
    const [first, second, other] = [
      move('a', 'checks', 3),
      move('a', 'done', 3),
      move('b', 'done', 3),
    ];

    expect(basedOn(second, first, 4)).toMatchObject({ revision: 4 });
    expect(basedOn(other, first, 4)).toMatchObject({ revision: 3 });
  });

  it('falls with the refused write only where it needed it', () => {
    expect(fallsWith(assign('a'), add('a'))).toBe(true);
    expect(fallsWith(move('a', 'done'), move('a', 'checks'))).toBe(true);
    expect(fallsWith(assign('a'), move('a', 'checks'))).toBe(false);
    expect(fallsWith(move('b', 'done'), add('a'))).toBe(false);
  });
});

describe('a write may wait for the network', () => {
  const waits = (write: TaskWrite, over: Partial<TaskResponseDto> = {}) =>
    mayWait(write, {
      lines: [LINE],
      tasks: [{ ...drafted('a'), ...over }],
    });

  it('when no agent starts or stops because of it', () => {
    expect(waits(move('a', 'checks'))).toBe(true);
    expect(waits(move('a', 'done'))).toBe(true);
    expect(waits(remove('a'))).toBe(true);
    expect(waits(add('c'))).toBe(true);
    expect(waits(assign('a'), { progress: 'in-progress' })).toBe(true);
  });

  it('but not when it would start an agent', () => {
    expect(waits(move('a', 'build'))).toBe(false);
    expect(
      waits(move('a', 'done'), {
        blocks: [{ id: 'z', title: 'Z', teamId: 't', station: null }],
      }),
    ).toBe(false);
    expect(mayWait(add('c', 'build'), { lines: [LINE], tasks: [] })).toBe(
      false,
    );
  });

  it('nor when another task was just set to wait for it', () => {
    const board = [drafted('a'), drafted('b')];
    const behind: TaskWrite = {
      ...of('b'),
      kind: 'block',
      was: [],
      blockedBy: [{ id: 'a', title: 'a', teamId: 't', station: null }],
    };

    expect(
      mayWait(move('a', 'done'), {
        lines: [LINE],
        tasks: withWrites(board, [behind]),
      }),
    ).toBe(false);
  });

  it('nor when it would stop one', () => {
    expect(waits(move('a', 'done'), { progress: 'in-progress' })).toBe(false);
    expect(waits(remove('a'), { progress: 'queued' })).toBe(false);
  });

  it('nor when the board does not know the task or the station', () => {
    expect(waits(move('b', 'done'))).toBe(false);
    expect(waits(move('a', 'elsewhere'))).toBe(false);
  });
});

describe('waitsFor', () => {
  const adding: TaskWrite = {
    ...of('new'),
    kind: 'add',
    lineId: 'line_1',
    task: drafted('new'),
    attachments: ['file_1'],
  };
  const block: TaskWrite = {
    ...of('other'),
    kind: 'block',
    blockedBy: [partial<LinkedTaskResponseDto>({ id: 'new' })],
    was: [],
  };

  it('holds back what changes or names a task that is not added yet', () => {
    expect(waitsFor(move('new', 'checks'), adding)).toBe(true);
    expect(
      waitsFor({ ...move('other', 'checks'), afterTaskId: 'new' }, adding),
    ).toBe(true);
    expect(waitsFor(block, adding)).toBe(true);
    expect(waitsFor(move('other', 'checks'), adding)).toBe(false);
  });
});
