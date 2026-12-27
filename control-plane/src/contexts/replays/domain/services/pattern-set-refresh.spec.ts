import {
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import {
  MOST_PATTERN_ENTRIES,
  patternTasksLackOf,
  replayablePatternTasks,
  takeablePatternTasks,
  withPatternTasks,
} from '@replays/domain/services/pattern-set-refresh';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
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

const setOf = (
  count: number,
  addedAt: (at: number) => Date = (at) => daysAgo(30 - at),
): ReplaySet =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of('set_1'),
    station: STATION,
    entries: Array.from({ length: count }, (_, at) =>
      ReplaySetEntry.of({
        runId: RunId.of(`kept_${at}`),
        taskId: TaskId.of(`kept_task_${at}`),
        endedAt: daysAgo(30 - at),
        addedAt: addedAt(at),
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

const originalsOf = (firstRuns: ReadonlySet<string>) => ({
  outcomes: new Map<string, OriginalOutcome>(),
  references: referencesOf([...firstRuns]),
  firstRuns,
});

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
        repinned: [],
      },
      newestFirst: [
        ran('p1_new', 'p1'),
        ran('p1_old', 'p1', daysAgo(2)),
        ran('p2', 'p2'),
        ran('p3', 'p3'),
      ],
      tasks: tasks('p1', 'p2', 'p3'),
      taskCaused: new Set(),
      originals: {
        ...originalsOf(new Set(['p1_new', 'p1_old', 'p2', 'p3'])),
        references: referencesOf(['p1_new', 'p1_old', 'p2']),
      },
      runs: { recent: [], held: [] },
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
        repinned: [],
      },
      newestFirst: [
        ran('p1_round_2', 'p1'),
        ran('p2_round_2', 'p2'),
        ran('p1_first', 'p1', daysAgo(2)),
      ],
      tasks: tasks('p1', 'p2'),
      taskCaused: new Set(),
      originals: originalsOf(new Set(['p1_first'])),
      runs: { recent: [], held: [] },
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
        repinned: [],
      },
      newestFirst: [ran('kept_0', 'kept_task_0'), ran('p1', 'p1')],
      tasks: tasks('kept_task_0', 'p1'),
      taskCaused: new Set(),
      originals: originalsOf(new Set(['kept_0', 'p1'])),
      runs: { recent: [], held: [] },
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
        repinned: [],
      },
      newestFirst: [ran('p1', 'p1'), ran('p2', 'p2')],
      tasks: tasks('p1', 'p2'),
      taskCaused: new Set(),
      originals: originalsOf(new Set(['p1', 'p2'])),
      runs: { recent: [], held: [] },
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual(['p1', 'p2']);
    expect(changes.remove.map((each) => each.value)).toEqual(['kept_0']);
    expect(set.refresh(changes, NOW, SetUsers.none()).entries).toHaveLength(
      REPLAY_SET_SIZE,
    );
  });

  it('brings in no run a plain refresh right after would trade a run of the pattern for, though that one was just pinned again', () => {
    const minutesAgo = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60 * 1_000);
    const held = [
      { run: 'p0', days: 40, addedAt: daysAgo(40) },
      ...Array.from({ length: 14 }, (_, at) => ({
        run: `accepted_${at}`,
        days: 10 + at / 100,
        addedAt: minutesAgo(5),
      })),
      ...Array.from({ length: 15 }, (_, at) => ({
        run: `sent_${at}`,
        days: 20 + at / 100,
        addedAt: daysAgo(15),
      })),
    ];
    const known = [...held.map((each) => each.run), 'sent_waiting', 'p1'];
    const outcomes = new Map<string, OriginalOutcome>(
      known.map((run) => [
        run,
        run.startsWith('sent') ? 'sent-back' : 'accepted',
      ]),
    );
    const set = ReplaySet.rehydrate({
      id: ReplaySetId.of('set_1'),
      station: STATION,
      entries: held.map((each) =>
        ReplaySetEntry.of({
          runId: RunId.of(each.run),
          taskId: TaskId.of(each.run),
          endedAt: daysAgo(each.days),
          addedAt: each.addedAt,
          reference: acceptedOf(RunId.of(each.run)),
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
    const recent = [ran('sent_waiting', 'sent_waiting', daysAgo(1))];
    const originals = {
      outcomes,
      references: referencesOf(known),
      firstRuns: new Set(known),
      unresolved: new Set(['p0']),
    };
    const changes = withPatternTasks({
      set,
      changes: refreshOf(set, { recent: recent, held: [] }, originals, NOW),
      newestFirst: [ran('p1', 'p1', daysAgo(2))],
      tasks: tasks('p0', 'p1'),
      taskCaused: new Set(),
      originals,
      runs: { recent, held: [] },
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual(['p0']);
    expect(changes.remove.map((each) => each.value)).toEqual(['p0']);
  });

  it('takes no room from an entry the refresh pins again, but from the oldest other one', () => {
    const set = setOf(REPLAY_SET_SIZE);
    const kept = set.runs.map((each) => each.value);
    const originals = {
      outcomes: new Map<string, OriginalOutcome>(),
      references: referencesOf([...kept, 'p1']),
      firstRuns: new Set([...kept, 'p1']),
      unresolved: new Set(['kept_20']),
    };
    const changes = withPatternTasks({
      set,
      changes: refreshOf(set, { recent: [], held: [] }, originals, NOW),
      newestFirst: [ran('p1', 'p1')],
      tasks: tasks('p1'),
      taskCaused: new Set(),
      originals,
      runs: { recent: [], held: [] },
      at: NOW,
    });
    const refreshed = set
      .refresh(changes, NOW, SetUsers.none())
      .runs.map((each) => each.value);

    expect(kept.filter((run) => !refreshed.includes(run))).toEqual(['kept_0']);
  });

  it('takes no room from a run the set took in lately, so two patterns’ searches do not take each other’s runs out in turn (R11 replay stall)', () => {
    const minutesAgo = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60 * 1_000);
    const refreshed = (set: ReplaySet) =>
      withPatternTasks({
        set,
        changes: {
          add: [],
          remove: [],
          references: referencesOf(['p1']),
          repinned: [],
        },
        runs: { recent: [], held: [] },
        newestFirst: [ran('p1', 'p1')],
        tasks: tasks('p1'),
        taskCaused: new Set(),
        originals: originalsOf(new Set(['p1'])),
        at: NOW,
      });

    // The oldest entry is another pattern's run, taken in a minute ago.
    expect(
      refreshed(
        setOf(REPLAY_SET_SIZE, (at) => (at === 0 ? minutesAgo(1) : daysAgo(1))),
      ).remove.map((each) => each.value),
    ).toEqual(['kept_1']);
    // A set filled a minute ago still makes room, from the runs of that fill.
    expect(
      refreshed(
        setOf(REPLAY_SET_SIZE, (at) =>
          at === 0 ? minutesAgo(1) : minutesAgo(2),
        ),
      ).remove.map((each) => each.value),
    ).toEqual(['kept_1']);
  });

  it('brings in a pattern task’s run though the same refresh pins another run of the pattern again', () => {
    const set = setOf(2);
    const originals = {
      outcomes: new Map<string, OriginalOutcome>(),
      references: referencesOf(['kept_0', 'kept_1', 'p1']),
      firstRuns: new Set(['kept_0', 'kept_1', 'p1']),
      unresolved: new Set(['kept_0']),
    };
    const changes = withPatternTasks({
      set,
      changes: refreshOf(set, { recent: [], held: [] }, originals, NOW),
      newestFirst: [ran('p1', 'p1')],
      tasks: tasks('kept_task_0', 'p1'),
      taskCaused: new Set(),
      originals,
      runs: { recent: [], held: [] },
      at: NOW,
    });

    expect(changes.add.map((each) => each.runId.value)).toEqual([
      'kept_0',
      'p1',
    ]);
  });

  it('gives the pattern at most half the set', () => {
    const many = Array.from({ length: REPLAY_SET_SIZE }, (_, at) => `p${at}`);

    expect(
      withPatternTasks({
        set: setOf(0),
        changes: {
          add: [],
          remove: [],
          references: referencesOf(many),
          repinned: [],
        },
        newestFirst: many.map((each) => ran(each, each)),
        tasks: tasks(...many),
        taskCaused: new Set(),
        originals: originalsOf(new Set(many)),
        runs: { recent: [], held: [] },
        at: NOW,
      }).add,
    ).toHaveLength(MOST_PATTERN_ENTRIES);
  });

  it('makes room by the rule a plain refresh trades by, so the two refreshes never undo each other (R11 replay stall)', () => {
    // As on r11-b: a full set that holds mostly runs people sent back, the pattern's runs among them, and its two oldest runs accepted.
    const runs: readonly {
      readonly run: string;
      readonly task: string;
      readonly days: number;
      readonly outcome: OriginalOutcome;
    }[] = [
      { run: 'accepted_old_0', task: 'a0', days: 20, outcome: 'accepted' },
      { run: 'p1_run', task: 'p1', days: 19, outcome: 'sent-back' },
      { run: 'p2_run', task: 'p2', days: 18, outcome: 'sent-back' },
      { run: 'accepted_old_1', task: 'a1', days: 17, outcome: 'accepted' },
      ...Array.from({ length: 20 }, (_, at) => ({
        run: `sent_${at}`,
        task: `s${at}`,
        days: 16 - at / 2,
        outcome: 'sent-back' as const,
      })),
      ...Array.from({ length: 8 }, (_, at) => ({
        run: `accepted_${at}`,
        task: `a_new_${at}`,
        days: 5 - at / 2,
        outcome: 'accepted' as const,
      })),
    ];
    const outcomes = new Map<string, OriginalOutcome>(
      runs.map((each) => [each.run, each.outcome]),
    );
    const newestFirst = [...runs]
      .sort((one, other) => one.days - other.days)
      .map((each) => ran(each.run, each.task, daysAgo(each.days)));
    const originals = {
      outcomes,
      references: referencesOf(runs.map((each) => each.run)),
      firstRuns: new Set(runs.map((each) => each.run)),
    };
    const inSet = (run: string) => run !== 'p1_run' && run !== 'p2_run';
    let set = ReplaySet.rehydrate({
      id: ReplaySetId.of('set_1'),
      station: STATION,
      entries: runs
        .filter((each) => inSet(each.run))
        .map((each) =>
          ReplaySetEntry.of({
            runId: RunId.of(each.run),
            taskId: TaskId.of(each.task),
            endedAt: daysAgo(each.days),
            addedAt: daysAgo(each.days),
            reference: acceptedOf(RunId.of(each.run)),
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
    const changed: boolean[] = [];

    // The pattern's search and another search at the station each refresh the set before they are refused, and a set that changed asks both again.
    for (let round = 0; round < 6; round += 1) {
      const plain = refreshOf(
        set,
        { recent: newestFirst, held: [] },
        originals,
        NOW,
      );
      const changes =
        round % 2 === 0
          ? withPatternTasks({
              set,
              changes: plain,
              newestFirst,
              tasks: tasks('p1', 'p2'),
              taskCaused: new Set(),
              originals,
              runs: { recent: newestFirst, held: [] },
              at: NOW,
            })
          : plain;

      changed.push(changes.add.length > 0 || changes.remove.length > 0);
      set = set.refresh(changes, NOW, SetUsers.none());
    }

    expect(changed).toEqual([true, false, false, false, false, false]);
    expect(set.runs.map((each) => each.value)).toEqual(
      expect.arrayContaining(['p1_run', 'p2_run', 'accepted_old_0']),
    );
    expect(set.runs.map((each) => each.value)).not.toContain('sent_0');
  });
});

describe('the pattern’s tasks a replay could start from', () => {
  it('are those with an accepted first run at the station, even while a full set has no room for them', () => {
    const settled = setOf(REPLAY_SET_SIZE, (at) =>
      at === 0 ? daysAgo(1) : new Date(NOW.getTime() - 5 * 60_000),
    );
    const kept = settled.runs.map((each) => each.value);
    const newestFirst = [
      ran('kept_0', 'kept_task_0', daysAgo(30)),
      ran('p1_run', 'p1', daysAgo(40)),
      ran('p2_later', 'p2'),
      ran('p3_unaccepted', 'p3'),
      { ...ran('p4_gone', 'p4'), unreplayableReason: 'archive-gone' as const },
    ];
    const originals = {
      outcomes: new Map<string, OriginalOutcome>([
        ...kept.map((each): [string, OriginalOutcome] => [each, 'accepted']),
        ['kept_0', 'sent-back'],
        ['p1_run', 'accepted'],
      ]),
      references: referencesOf([...kept, 'p1_run', 'p2_later', 'p4_gone']),
      firstRuns: new Set([...kept, 'p1_run', 'p3_unaccepted', 'p4_gone']),
    };
    const input = {
      set: settled,
      runs: { recent: newestFirst, held: [] },
      newestFirst,
      tasks: tasks('p1', 'p2', 'p3', 'p4', 'p5'),
      taskCaused: new Set<string>(),
      originals,
      at: NOW,
    };

    expect(
      withPatternTasks({
        ...input,
        changes: refreshOf(settled, input.runs, originals, NOW),
      }).add,
    ).toEqual([]);
    expect(replayablePatternTasks(input)).toEqual(tasks('p1'));
  });

  it.each([
    [[], true, 'unreplayable'],
    [[], false, 'unreplayable'],
    [['p1'], true, 'without-room'],
    [['p1'], false, 'not-refreshed'],
  ] as const)(
    'with %j of them and the set refreshed: %s, a set that holds none lacks them as %s',
    (replayable, refreshed, lack) => {
      expect(
        patternTasksLackOf({ replayable: tasks(...replayable), refreshed }),
      ).toBe(lack);
    },
  );
});

describe('the tasks a pattern search’s set could still take in', () => {
  // A full set of ten runs of each outcome, eleven tasks of the pattern, all sent back, and one accepted run a plain refresh would trade for.
  const pattern = Array.from({ length: 11 }, (_, at) => `p${at}`);
  const kept = Array.from({ length: REPLAY_SET_SIZE }, (_, at) => `kept_${at}`);
  const originals = {
    outcomes: new Map<string, OriginalOutcome>([
      ...kept.map((each, at): [string, OriginalOutcome] => [
        each,
        (['accepted', 'sent-back', 'failed'] as const)[at % 3],
      ]),
      ...pattern.map((each): [string, OriginalOutcome] => [each, 'sent-back']),
      ['spare', 'accepted'],
    ]),
    references: referencesOf([...kept, ...pattern, 'spare']),
    firstRuns: new Set([...kept, ...pattern, 'spare']),
  };
  const asked = (set: ReplaySet) => ({
    set,
    runs: { recent: [ran('spare', 'spare_task')], held: [] },
    newestFirst: pattern.map((each) => ran(each, each)),
    tasks: tasks(...pattern),
    taskCaused: new Set<string>(),
    originals,
    at: NOW,
  });
  const taken = (set: ReplaySet) => {
    const input = asked(set);

    return withPatternTasks({
      ...input,
      changes: refreshOf(set, input.runs, originals, NOW),
    });
  };
  const patternTasksIn = (set: ReplaySet) =>
    set.entries.filter((each) => pattern.includes(each.taskId.value)).length;

  it('are none once a plain refresh would give one more up again', () => {
    const set = setOf(REPLAY_SET_SIZE);
    const refreshed = set.refresh(taken(set), NOW, SetUsers.none());

    expect(patternTasksIn(refreshed)).toBe(10);
    expect(takeablePatternTasks(asked(refreshed))).toEqual([]);
  });

  it('are those whose room only runs taken in lately hold', () => {
    const minutesAgo = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60_000);
    // Of runs all taken in lately, a pattern takes room only from the first fill: here one run that was sent back.
    const set = setOf(REPLAY_SET_SIZE, (at) => minutesAgo(at === 1 ? 10 : 5));

    expect(taken(set).add).toHaveLength(1);
    expect(takeablePatternTasks(asked(set))).toEqual(
      tasks(...pattern.slice(0, 10)),
    );
  });

  it('are those only the refresh after the next brings in, as each changes the mix of outcomes', () => {
    const outcomes = ['accepted', 'sent-back', 'failed'] as const;
    const twelve = Array.from({ length: 12 }, (_, at) => `p${at}`);
    const held = Array.from({ length: 10 }, (_, at) => `kept_${at}`);
    const recent = Array.from({ length: 20 }, (_, at) => `recent_${at}`);
    const names = [...twelve, ...held, ...recent];
    const mixed = (each: string, at: number): [string, OriginalOutcome] => [
      each,
      outcomes[at % 3],
    ];
    const known = {
      outcomes: new Map<string, OriginalOutcome>([
        ...held.map(mixed),
        ...recent.map(mixed),
        ...twelve.map((each): [string, OriginalOutcome] => [each, 'accepted']),
      ]),
      references: referencesOf(names),
      firstRuns: new Set(names),
    };
    const input = {
      runs: {
        recent: recent.map((each, at) =>
          ran(each, `${each}_task`, daysAgo(at / 10)),
        ),
        held: [],
      },
      newestFirst: twelve.map((each) => ran(each, each)),
      tasks: tasks(...twelve),
      taskCaused: new Set<string>(),
      originals: known,
    };
    const refreshedAfter = (set: ReplaySet, minutes: number): ReplaySet => {
      const at = new Date(NOW.getTime() + minutes * 60_000);

      return set.refresh(
        withPatternTasks({
          ...input,
          set,
          changes: refreshOf(set, input.runs, known, at),
          at,
        }),
        at,
        SetUsers.none(),
      );
    };
    const heldOf = (set: ReplaySet): number =>
      set.entries.filter((each) => twelve.includes(each.taskId.value)).length;
    const first = refreshedAfter(setOf(10), 0);
    const second = refreshedAfter(first, 15);

    expect([
      heldOf(first),
      heldOf(second),
      heldOf(refreshedAfter(second, 30)),
    ]).toEqual([11, 11, 12]);
    expect(
      takeablePatternTasks({ ...input, set: first, at: NOW }),
    ).toHaveLength(1);
  });
});
