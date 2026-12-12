import {
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import {
  MOST_PATTERN_ENTRIES,
  withPatternTasks,
} from '@replays/domain/services/pattern-set-refresh';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1_000;

const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

const ran = (run: string, task: string, endedAt = NOW): Replayable => ({
  runId: RunId.of(run),
  taskId: TaskId.of(task),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  endedAt,
});

const setOf = (count: number): ReplaySet =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of('set_1'),
    station: STATION,
    entries: Array.from({ length: count }, (_, at) =>
      ReplaySetEntry.of({
        runId: RunId.of(`kept_${at}`),
        taskId: TaskId.of(`kept_task_${at}`),
        endedAt: daysAgo(30 - at),
        addedAt: daysAgo(30 - at),
        reference: acceptedOf(RunId.of(`kept_${at}`)),
      }),
    ),
    createdAt: daysAgo(60),
    refreshedAt: null,
    lastRefresh: null,
    failedRefreshes: null,
    stationGoneAt: null,
    dropped: [],
    version: 0,
  });

const referencesOf = (runs: readonly string[]) =>
  new Map(runs.map((each) => [each, acceptedOf(RunId.of(each))]));

const tasks = (...names: string[]) => names.map((each) => TaskId.of(each));

describe('a refresh for a pattern search', () => {
  it('brings in the newest run of each pattern task the set lacks, if the team accepted it', () => {
    const set = setOf(3);
    const changes = withPatternTasks({
      set,
      changes: {
        add: [],
        remove: [],
        references: referencesOf(['p1_new', 'p1_old', 'p2']),
      },
      newestFirst: [
        ran('p1_new', 'p1'),
        ran('p1_old', 'p1', daysAgo(2)),
        ran('p2', 'p2'),
        ran('p3', 'p3'),
      ],
      tasks: tasks('p1', 'p2', 'p3'),
      taskCaused: new Set(),
      firstRuns: new Set(['p1_new', 'p1_old', 'p2', 'p3']),
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual([
      'p1_new',
      'p2',
    ]);
    expect(changes.remove).toEqual([]);
    expect(
      set
        .refresh(changes, NOW, SetUsers.none())
        .entries.map((each) => each.taskId.value),
    ).toEqual(['kept_task_0', 'kept_task_1', 'kept_task_2', 'p1', 'p2']);
  });

  it('brings in the station’s first run of a pattern task, not a later round of it (DOP-60)', () => {
    const changes = withPatternTasks({
      set: setOf(0),
      changes: {
        add: [],
        remove: [],
        references: referencesOf(['p1_round_2', 'p1_first', 'p2_round_2']),
      },
      newestFirst: [
        ran('p1_round_2', 'p1'),
        ran('p2_round_2', 'p2'),
        ran('p1_first', 'p1', daysAgo(2)),
      ],
      tasks: tasks('p1', 'p2'),
      taskCaused: new Set(),
      firstRuns: new Set(['p1_first']),
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual(['p1_first']);
  });

  it('never brings back a run a person dropped, though it is a pattern task’s newest run (R11 F6)', () => {
    const set = setOf(1).drop(RunId.of('kept_0'), NOW, SetUsers.none());
    const changes = withPatternTasks({
      set,
      changes: {
        add: [],
        remove: [],
        references: referencesOf(['kept_0', 'p1']),
      },
      newestFirst: [ran('kept_0', 'kept_task_0'), ran('p1', 'p1')],
      tasks: tasks('kept_task_0', 'p1'),
      taskCaused: new Set(),
      firstRuns: new Set(['kept_0', 'p1']),
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual(['p1']);
    expect(set.refresh(changes, NOW, SetUsers.none()).runs).toEqual([
      RunId.of('p1'),
    ]);
  });

  it('makes room in a full set by leaving out other additions first, then the oldest other entries', () => {
    const set = setOf(REPLAY_SET_SIZE - 1);
    const changes = withPatternTasks({
      set,
      changes: {
        add: [ran('other', 'other_task')],
        remove: [],
        references: referencesOf(['other', 'p1', 'p2']),
      },
      newestFirst: [ran('p1', 'p1'), ran('p2', 'p2')],
      tasks: tasks('p1', 'p2'),
      taskCaused: new Set(),
      firstRuns: new Set(['p1', 'p2']),
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual(['p1', 'p2']);
    expect(changes.remove.map((each) => each.value)).toEqual(['kept_0']);
    expect(set.refresh(changes, NOW, SetUsers.none()).entries).toHaveLength(
      REPLAY_SET_SIZE,
    );
  });

  it('gives the pattern at most half the set', () => {
    const many = Array.from({ length: REPLAY_SET_SIZE }, (_, at) => `p${at}`);

    expect(
      withPatternTasks({
        set: setOf(0),
        changes: { add: [], remove: [], references: referencesOf(many) },
        newestFirst: many.map((each) => ran(each, each)),
        tasks: tasks(...many),
        taskCaused: new Set(),
        firstRuns: new Set(many),
        at: NOW,
      }).add,
    ).toHaveLength(MOST_PATTERN_ENTRIES);
  });
});
