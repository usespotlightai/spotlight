import {
  KEPT_RUN_MAX_AGE_MS,
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import {
  isDueForRefresh,
  REPLAY_SET_REFRESH_EVERY_MS,
  refreshCutoff,
  refreshOf,
  replayableUpToTheirAsk,
  UNFILLED_SET_REFRESH_EVERY_MS,
} from '@replays/domain/services/replay-set-refresh';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1_000;

const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

const recent = (
  run: string,
  task = `task_of_${run}`,
  endedAt = NOW,
): Replayable => ({
  runId: RunId.of(run),
  taskId: TaskId.of(task),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  endedAt,
});

const entry = (run: string, endedAt: Date, task = `task_of_${run}`) =>
  ReplaySetEntry.of({
    runId: RunId.of(run),
    taskId: TaskId.of(task),
    endedAt,
    addedAt: endedAt,
    reference: acceptedOf(RunId.of(run)),
  });

const setOf = (
  entries: readonly ReplaySetEntry[] = [],
  refreshedAt: Date | null = null,
): ReplaySet =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of('set_1'),
    station: STATION,
    entries,
    createdAt: daysAgo(200),
    refreshedAt,
    lastRefresh: null,
    failedRefreshes: null,
    stationGoneAt: null,
    dropped: [],
    version: 0,
  });

const outcomesOf = (
  outcomes: Record<string, OriginalOutcome>,
): ReadonlyMap<string, OriginalOutcome> => new Map(Object.entries(outcomes));

const NO_OUTCOMES = outcomesOf({});

const refreshing = (
  set: ReplaySet,
  runs: readonly Replayable[],
  outcomes: ReadonlyMap<string, OriginalOutcome>,
  at: Date,
  taskCaused?: ReadonlySet<string>,
  unreferenced: readonly string[] = [],
  laterRuns: readonly string[] = [],
) =>
  refreshOf(
    set,
    { recent: runs, held: runs.filter((each) => set.includes(each.runId)) },
    {
      outcomes,
      references: new Map(
        [...runs.map((each) => each.runId), ...set.runs]
          .filter((run) => !unreferenced.includes(run.value))
          .map((run) => [run.value, acceptedOf(run)]),
      ),
      firstRuns: firstRunsAmong(
        [...runs.map((each) => each.runId), ...set.runs],
        laterRuns,
      ),
    },
    at,
    taskCaused,
  );

const firstRunsAmong = (
  runs: readonly RunId[],
  laterRuns: readonly string[] = [],
): ReadonlySet<string> =>
  new Set(
    runs.map((each) => each.value).filter((each) => !laterRuns.includes(each)),
  );

const added = (changes: ReturnType<typeof refreshOf>) =>
  changes.add.map((each) => each.runId.value);

const removed = (changes: ReturnType<typeof refreshOf>) =>
  changes.remove.map((each) => each.value);

const runsNamed = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, at) => `${prefix}_${at}`);

describe('refreshOf', () => {
  it('fills an empty set with the newest run of each task', () => {
    const changes = refreshing(
      setOf(),
      [
        recent('run_3', 'task_a'),
        recent('run_2', 'task_b'),
        recent('run_1', 'task_a'),
      ],
      NO_OUTCOMES,
      NOW,
    );

    expect(added(changes)).toEqual(['run_3', 'run_2']);
    expect(removed(changes)).toEqual([]);
  });

  it('picks the station’s first run of each task, never a send-back, rebase or retry round (DOP-60)', () => {
    const changes = refreshing(
      setOf(),
      [
        recent('rebase_round', 'task_a'),
        recent('send_back_round', 'task_a'),
        recent('first_of_b', 'task_b'),
        recent('retry_round', 'task_c'),
        recent('first_of_a', 'task_a'),
      ],
      NO_OUTCOMES,
      NOW,
      undefined,
      [],
      ['rebase_round', 'send_back_round', 'retry_round'],
    );

    expect(added(changes)).toEqual(['first_of_b', 'first_of_a']);
  });

  it('lets a later round of a task go from the set and takes the task’s first run instead (DOP-60)', () => {
    const changes = refreshing(
      setOf([entry('kept', NOW), entry('send_back_round', NOW, 'task_a')]),
      [recent('first_of_a', 'task_a', daysAgo(1))],
      NO_OUTCOMES,
      NOW,
      undefined,
      [],
      ['send_back_round'],
    );

    expect(removed(changes)).toEqual(['send_back_round']);
    expect(added(changes)).toEqual(['first_of_a']);
  });

  it('evens out how the runs of the set turned out, accepted ones first', () => {
    const changes = refreshing(
      setOf([entry('failed_0', NOW), entry('failed_1', NOW)]),
      [
        recent('failed_2'),
        recent('failed_3'),
        recent('sent_1'),
        recent('accepted_1'),
      ],
      outcomesOf({
        failed_0: 'failed',
        failed_1: 'failed',
        failed_2: 'failed',
        failed_3: 'failed',
        sent_1: 'sent-back',
        accepted_1: 'accepted',
      }),
      NOW,
    );

    expect(added(changes)).toEqual([
      'accepted_1',
      'sent_1',
      'failed_2',
      'failed_3',
    ]);
  });

  it('fills a free place with a run whose outcome is known before a newer one nobody knows the outcome of', () => {
    const accepted = runsNamed('accepted', REPLAY_SET_SIZE - 1);
    const changes = refreshing(
      setOf(accepted.map((run) => entry(run, NOW))),
      [recent('unknown'), recent('accepted_later')],
      outcomesOf(
        Object.fromEntries(
          [...accepted, 'accepted_later'].map((run) => [run, 'accepted']),
        ),
      ),
      NOW,
    );

    expect(added(changes)).toEqual(['accepted_later']);
  });

  it('takes only runs whose task has an accepted change, lets go of kept ones without, and evens out the rest', () => {
    const changes = refreshing(
      setOf([entry('kept_failed', NOW), entry('kept_unaccepted', daysAgo(1))]),
      [
        recent('unaccepted'),
        recent('failed_1'),
        recent('sent_1'),
        recent('accepted_1'),
      ],
      outcomesOf({
        kept_failed: 'failed',
        kept_unaccepted: 'accepted',
        unaccepted: 'accepted',
        failed_1: 'failed',
        sent_1: 'sent-back',
        accepted_1: 'accepted',
      }),
      NOW,
      undefined,
      ['kept_unaccepted', 'unaccepted'],
    );

    expect(removed(changes)).toEqual(['kept_unaccepted']);
    expect(added(changes)).toEqual(['accepted_1', 'sent_1', 'failed_1']);
  });

  it('re-pins an entry whose pinned reference gives the judge nothing, and lets it go when nothing resolves now either', () => {
    const set = setOf([
      entry('kept', NOW),
      entry('repinned', daysAgo(1)),
      entry('dropped', daysAgo(2)),
    ]);
    const changes = refreshOf(
      set,
      { recent: [], held: [] },
      {
        outcomes: NO_OUTCOMES,
        references: new Map([
          ['kept', acceptedOf(RunId.of('kept'))],
          ['repinned', acceptedOf(RunId.of('repinned'), ['cs_own'])],
        ]),
        firstRuns: firstRunsAmong(set.runs),
        unresolved: new Set(['repinned', 'dropped']),
      },
      NOW,
    );

    expect(removed(changes)).toEqual(['dropped', 'repinned']);
    expect(added(changes)).toEqual(['repinned']);

    const refreshed = set.refresh(changes, NOW, SetUsers.none());

    expect(refreshed.runs.map((each) => each.value)).toEqual([
      'kept',
      'repinned',
    ]);
    expect(
      refreshed.entries.find((each) => each.runId.value === 'repinned')
        ?.reference.stacks,
    ).toEqual(['cs_own']);
  });

  it('re-pins an entry pinned with no stacks once its run has stacks, though the empty pin still resolves', () => {
    const set = setOf([entry('kept', NOW), entry('stackless', daysAgo(1))]);
    const changes = refreshOf(
      set,
      { recent: [], held: [] },
      {
        outcomes: NO_OUTCOMES,
        references: new Map([
          ['kept', acceptedOf(RunId.of('kept'))],
          ['stackless', acceptedOf(RunId.of('stackless'), ['cs_own'])],
        ]),
        firstRuns: firstRunsAmong(set.runs),
      },
      NOW,
    );

    expect(removed(changes)).toEqual(['stackless']);
    expect(added(changes)).toEqual(['stackless']);
    expect(
      set
        .refresh(changes, NOW, SetUsers.none())
        .entries.find((each) => each.runId.value === 'stackless')?.reference
        .stacks,
    ).toEqual(['cs_own']);
  });

  describe('an entry pinned to its own run whose station kept a later run of the task since (R11-P1-88)', () => {
    const set = setOf([
      ReplaySetEntry.of({
        runId: RunId.of('first'),
        taskId: TaskId.of('task_1'),
        endedAt: NOW,
        addedAt: NOW,
        reference: AcceptedReference.of({
          run: RunId.of('first'),
          stacks: ['cs_first'],
        }),
      }),
    ]);
    const refreshedAs = (outcome: 'sent-back' | 'accepted') =>
      refreshOf(
        set,
        { recent: [], held: [] },
        {
          outcomes: outcomesOf({ first: outcome }),
          references: new Map([
            ['first', acceptedOf(RunId.of('reworked'), ['cs_reworked'])],
          ]),
          firstRuns: firstRunsAmong(set.runs),
        },
        NOW,
      );

    it('re-pins to the kept run once it is on the sent-back side', () => {
      const changes = refreshedAs('sent-back');

      expect(removed(changes)).toEqual(['first']);
      expect(added(changes)).toEqual(['first']);
      expect(
        set
          .refresh(changes, NOW, SetUsers.none())
          .referenceOf(RunId.of('first'))?.run.value,
      ).toBe('accepted_reworked');
    });

    it('keeps its pin while it was accepted as it was', () => {
      const changes = refreshedAs('accepted');

      expect(removed(changes)).toEqual([]);
      expect(added(changes)).toEqual([]);
    });
  });

  it('re-pins an entry pinned with no stacks to a fresh reference naming another accepted run', () => {
    const set = setOf([entry('run_1', NOW)]);
    const fresh = AcceptedReference.of({
      run: RunId.of('accepted_later'),
      stacks: ['cs_later'],
    });
    const changes = refreshOf(
      set,
      { recent: [], held: [] },
      {
        outcomes: NO_OUTCOMES,
        references: new Map([['run_1', fresh]]),
        firstRuns: firstRunsAmong(set.runs),
      },
      NOW,
    );

    expect(added(changes)).toEqual(['run_1']);
    expect(
      set.refresh(changes, NOW, SetUsers.none()).entries[0]?.reference,
    ).toEqual(fresh);
  });

  it('skips runs that cannot be replayed, worked no task or worked elsewhere', () => {
    const changes = refreshing(
      setOf(),
      [
        {
          ...recent('unreplayable'),
          unreplayableReason: 'no-starting-point',
          reason: 'It never reported a starting point.',
        },
        { ...recent('taskless'), taskId: null },
        { ...recent('elsewhere'), stationId: StationId.of('station_ship') },
        recent('run_1'),
      ],
      NO_OUTCOMES,
      NOW,
    );

    expect(added(changes)).toEqual(['run_1']);
  });

  it('lets go of a kept run that asked a person, and keeps one the line may still fit again', () => {
    const changes = refreshing(
      setOf([entry('run_1', NOW), entry('run_2', NOW)]),
      [
        {
          ...recent('run_1'),
          unreplayableReason: 'asked-a-person',
          reason:
            'It went on with a person’s answer, which a replay cannot give.',
        },
        {
          ...recent('run_2'),
          unreplayableReason: 'repository-missing',
          reason: 'It ran without repository acme/web, which the line has now.',
        },
        recent('run_3'),
      ],
      NO_OUTCOMES,
      NOW,
    );

    expect(removed(changes)).toEqual(['run_1']);
    expect(added(changes)).toEqual(['run_3']);
  });

  it.each(['archive-gone', 'task-gone'] as const)(
    'lets go of a kept run that can never be replayed again: %s',
    (unreplayableReason) => {
      const changes = refreshing(
        setOf([entry('run_1', NOW)]),
        [{ ...recent('run_1'), unreplayableReason, reason: 'It is gone.' }],
        NO_OUTCOMES,
        NOW,
      );

      expect(removed(changes)).toEqual(['run_1']);
      expect(added(changes)).toEqual([]);
    },
  );

  it('keeps a run while a file of its briefing cannot be found', () => {
    const changes = refreshing(
      setOf([entry('run_1', NOW)]),
      [
        {
          ...recent('run_1'),
          unreplayableReason: 'attachments-gone',
          reason: 'A file is gone.',
        },
      ],
      NO_OUTCOMES,
      NOW,
    );

    expect(removed(changes)).toEqual([]);
  });

  it('lets go of a held run that went on with an answer though it is not among the recent ones, and keeps one nothing is known of', () => {
    const set = setOf([entry('answered', NOW), entry('unknown', NOW)]);
    const changes = refreshOf(
      set,
      {
        recent: [],
        held: [
          {
            runId: RunId.of('answered'),
            unreplayableReason: 'asked-a-person',
          },
        ],
      },
      {
        outcomes: NO_OUTCOMES,
        references: new Map(
          set.runs.map((run) => [run.value, acceptedOf(run)]),
        ),
        firstRuns: firstRunsAmong(set.runs),
      },
      NOW,
    );

    expect(removed(changes)).toEqual(['answered']);
  });

  it('lets go of a kept run that asked a person, though its pinned reference gives the judge nothing either', () => {
    const set = setOf([entry('run_1', NOW)]);
    const changes = refreshOf(
      set,
      {
        recent: [],
        held: [
          {
            runId: RunId.of('run_1'),
            unreplayableReason: 'asked-a-person',
          },
        ],
      },
      {
        outcomes: NO_OUTCOMES,
        references: new Map([
          ['run_1', acceptedOf(RunId.of('run_1'), ['cs_own'])],
        ]),
        firstRuns: firstRunsAmong(set.runs),
        unresolved: new Set(['run_1']),
      },
      NOW,
    );

    expect(removed(changes)).toEqual(['run_1']);
    expect(added(changes)).toEqual([]);
  });

  it('lets go of a run whose task a reflection blamed, and never takes that task back', () => {
    const changes = refreshing(
      setOf([
        entry('run_1', NOW, 'task_blamed'),
        entry('run_2', NOW, 'task_kept'),
      ]),
      [recent('run_3', 'task_blamed'), recent('run_4', 'task_new')],
      NO_OUTCOMES,
      NOW,
      new Set(['task_blamed']),
    );

    expect(changes.remove.map((each) => each.value)).toEqual(['run_1']);
    expect(added(changes)).toEqual(['run_4']);
  });

  it('never takes a task the set covers', () => {
    const changes = refreshing(
      setOf([entry('run_1', NOW, 'task_kept')]),
      [recent('run_2', 'task_kept'), recent('run_4', 'task_new')],
      NO_OUTCOMES,
      NOW,
    );

    expect(added(changes)).toEqual(['run_4']);
  });

  it(`lets go of runs that ended more than ${KEPT_RUN_MAX_AGE_MS / DAY_MS} days ago, oldest first`, () => {
    const changes = refreshing(
      setOf([
        entry('young', daysAgo(10)),
        entry('old', daysAgo(91)),
        entry('older', daysAgo(120)),
        entry('at_the_limit', daysAgo(90)),
      ]),
      [],
      NO_OUTCOMES,
      NOW,
    );

    expect(removed(changes)).toEqual(['older', 'old']);
    expect(added(changes)).toEqual([]);
  });

  it('never takes a run that ended too long ago, so a retired run never comes back', () => {
    const set = setOf([entry('old', daysAgo(100), 'task_a')]);
    const old = recent('old', 'task_a', daysAgo(100));
    const changes = refreshing(
      set,
      [old, recent('ancient', 'task_b', daysAgo(95))],
      NO_OUTCOMES,
      NOW,
    );
    const refreshed = set.refresh(changes, NOW, SetUsers.none());

    expect(removed(changes)).toEqual(['old']);
    expect(added(changes)).toEqual([]);
    expect(
      added(
        refreshing(
          refreshed,
          [old],
          NO_OUTCOMES,
          new Date(NOW.getTime() + DAY_MS),
        ),
      ),
    ).toEqual([]);
  });

  it('never takes back a run a person dropped, and fills its place with the next eligible run', () => {
    const set = setOf([entry('run_1', NOW, 'task_a')]).drop(
      RunId.of('run_1'),
      NOW,
      SetUsers.none(),
    );
    const changes = refreshing(
      set,
      [recent('run_1', 'task_a'), recent('run_2', 'task_b')],
      NO_OUTCOMES,
      NOW,
    );

    expect(added(changes)).toEqual(['run_2']);
  });

  it('takes a newer run of the task of a run it lets go', () => {
    const changes = refreshing(
      setOf([entry('old', daysAgo(100), 'task_a')]),
      [recent('newer', 'task_a'), recent('old', 'task_a', daysAgo(100))],
      NO_OUTCOMES,
      NOW,
    );

    expect(removed(changes)).toEqual(['old']);
    expect(added(changes)).toEqual(['newer']);
  });

  it(`fills up to ${REPLAY_SET_SIZE} runs`, () => {
    const changes = refreshing(
      setOf(runsNamed('kept', 25).map((run) => entry(run, NOW))),
      runsNamed('recent', 10).map((run) => recent(run)),
      NO_OUTCOMES,
      NOW,
    );

    expect(added(changes)).toEqual(runsNamed('recent', 5));
    expect(removed(changes)).toEqual([]);
  });

  it('adds nothing to a full set', () => {
    const changes = refreshing(
      setOf(runsNamed('kept', REPLAY_SET_SIZE).map((run) => entry(run, NOW))),
      [recent('recent_0')],
      NO_OUTCOMES,
      NOW,
    );

    expect(changes).toMatchObject({ add: [], remove: [] });
  });

  it('gives up its oldest accepted runs for runs people sent back once full', () => {
    const accepted = runsNamed('accepted', REPLAY_SET_SIZE);
    const changes = refreshing(
      setOf(accepted.map((run, at) => entry(run, daysAgo(at + 1)))),
      runsNamed('sent', 3).map((run) => recent(run)),
      outcomesOf({
        ...Object.fromEntries(accepted.map((run) => [run, 'accepted'])),
        ...Object.fromEntries(
          runsNamed('sent', 3).map((run) => [run, 'sent-back']),
        ),
      }),
      NOW,
    );

    expect(added(changes)).toEqual(runsNamed('sent', 3));
    expect(removed(changes)).toEqual([...accepted].reverse().slice(0, 3));
  });

  it('gives up a run for one people sent back though that one is older', () => {
    const accepted = runsNamed('accepted', REPLAY_SET_SIZE);
    const changes = refreshing(
      setOf(accepted.map((run) => entry(run, daysAgo(1)))),
      [
        recent('sent_newer', 'task_newer', daysAgo(40)),
        recent('sent_older', 'task_older', daysAgo(50)),
      ],
      outcomesOf({
        ...Object.fromEntries(accepted.map((run) => [run, 'accepted'])),
        sent_newer: 'sent-back',
        sent_older: 'sent-back',
      }),
      NOW,
    );

    expect(added(changes)).toEqual(['sent_newer', 'sent_older']);
    expect(removed(changes)).toEqual(['accepted_0', 'accepted_1']);
  });

  it('stops giving up runs once that would no longer even the set out', () => {
    const accepted = runsNamed('accepted', 16);
    const sentBack = runsNamed('kept_sent', 14);
    const changes = refreshing(
      setOf([...accepted, ...sentBack].map((run) => entry(run, daysAgo(2)))),
      runsNamed('sent', 3).map((run) => recent(run)),
      outcomesOf({
        ...Object.fromEntries(accepted.map((run) => [run, 'accepted'])),
        ...Object.fromEntries(
          [...sentBack, ...runsNamed('sent', 3)].map((run) => [
            run,
            'sent-back',
          ]),
        ),
      }),
      NOW,
    );

    expect(added(changes)).toEqual(['sent_0']);
    expect(removed(changes)).toEqual(['accepted_0']);
  });

  it('counts the entries it re-pins when it weighs giving up runs', () => {
    const sentBack = runsNamed('kept_sent', 15);
    const repinned = runsNamed('repinned', 15);
    const set = setOf(
      [...sentBack, ...repinned].map((run) => entry(run, daysAgo(2))),
    );
    const runs = runsNamed('accepted', 3).map((run) => recent(run));

    const changes = refreshOf(
      set,
      { recent: runs, held: [] },
      {
        outcomes: outcomesOf({
          ...Object.fromEntries(sentBack.map((run) => [run, 'sent-back'])),
          ...Object.fromEntries(
            [...repinned, ...runsNamed('accepted', 3)].map((run) => [
              run,
              'accepted',
            ]),
          ),
        }),
        references: new Map(
          [...runs.map((each) => each.runId), ...set.runs].map((run) => [
            run.value,
            acceptedOf(run),
          ]),
        ),
        firstRuns: firstRunsAmong([
          ...runs.map((each) => each.runId),
          ...set.runs,
        ]),
        unresolved: new Set(repinned),
      },
      NOW,
    );

    expect(added(changes)).toEqual(repinned);
    expect(removed(changes)).toEqual(repinned);
  });

  it('changes nothing when no run is new', () => {
    const changes = refreshing(
      setOf([entry('run_1', NOW)]),
      [recent('run_1')],
      NO_OUTCOMES,
      NOW,
    );

    expect(changes).toMatchObject({ add: [], remove: [] });
  });

  it('gives changes the set takes', () => {
    const set = setOf([entry('old', daysAgo(100)), entry('kept', daysAgo(1))]);
    const changes = refreshing(
      set,
      [recent('new_1'), recent('new_2'), recent('kept')],
      NO_OUTCOMES,
      NOW,
    );

    expect(
      set.refresh(changes, NOW, SetUsers.none()).runs.map((each) => each.value),
    ).toEqual(['kept', 'new_1', 'new_2']);
  });
});

describe('isDueForRefresh', () => {
  const full = runsNamed('kept', REPLAY_SET_SIZE).map((run) => entry(run, NOW));
  const cutoff = refreshCutoff(NOW);

  it('makes a set never refreshed due', () => {
    expect(isDueForRefresh(setOf(), cutoff)).toBe(true);
  });

  it(`makes a full set due ${REPLAY_SET_REFRESH_EVERY_MS / DAY_MS} days after its last refresh`, () => {
    expect(isDueForRefresh(setOf(full, daysAgo(6)), cutoff)).toBe(false);
    expect(isDueForRefresh(setOf(full, daysAgo(8)), cutoff)).toBe(true);
  });

  it('makes a set that is not full due 15 minutes after its last refresh, so tasks merged since count soon', () => {
    const unfilled = [entry('run_1', NOW)];
    const minutesAgo = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60_000);

    expect(UNFILLED_SET_REFRESH_EVERY_MS).toBe(15 * 60_000);
    expect(isDueForRefresh(setOf(unfilled, minutesAgo(14)), cutoff)).toBe(
      false,
    );
    expect(isDueForRefresh(setOf(unfilled, minutesAgo(16)), cutoff)).toBe(true);
  });

  it('never makes a set at a gone station due', () => {
    expect(isDueForRefresh(setOf().stationLeft(NOW), cutoff)).toBe(false);
  });

  it('waits a minute after a failed refresh, twice as long after each next one, and at most an hour (R11-P3-37)', () => {
    const minutesLater = (minutes: number) =>
      new Date(NOW.getTime() + minutes * 60_000);
    const failed = (times: number) =>
      Array.from({ length: times }).reduce<ReplaySet>(
        (set) => set.refreshFailed(NOW),
        setOf(),
      );

    expect(failed(1).failedRefreshes).toEqual({
      count: 1,
      retryAt: minutesLater(1),
    });
    expect(failed(3).failedRefreshes?.retryAt).toEqual(minutesLater(4));
    expect(failed(20).failedRefreshes?.retryAt).toEqual(minutesLater(60));
    expect(isDueForRefresh(failed(3), cutoff)).toBe(false);
    expect(isDueForRefresh(failed(3), refreshCutoff(minutesLater(4)))).toBe(
      true,
    );
  });

  it('forgets its failed refreshes once a refresh succeeds', () => {
    const later = new Date(NOW.getTime() + 60_000);
    const refreshed = setOf()
      .refreshFailed(NOW)
      .refresh(
        { add: [], remove: [], references: new Map() },
        later,
        SetUsers.none(),
      );

    expect(refreshed.failedRefreshes).toBeNull();
  });
});

describe('a run whose first ask a person corrected by reply (R10-18)', () => {
  const wentOn = (run: string): Replayable => ({
    ...recent(run),
    unreplayableReason: 'asked-a-person',
    reason: 'It went on with a person’s answer, which a replay cannot give.',
  });
  const SIDES = outcomesOf({ corrected: 'sent-back', accepted: 'accepted' });

  it.each([
    ['corrected at its ask, on the sent-back side', 'corrected', true],
    ['corrected at its ask, yet read as accepted', 'accepted', false],
    ['not corrected at its ask', 'answered', false],
  ])('replays a run %s up to its ask: %s', (_, run, replayable) => {
    const [read] = replayableUpToTheirAsk(
      [wentOn(run)],
      new Set(['corrected', 'accepted']),
      SIDES,
    );

    expect(read.unreplayableReason === null).toBe(replayable);
  });

  it('adds the corrected run to the set, and lets go of a kept one whose reply turned out to answer it', () => {
    const changes = refreshing(
      setOf([entry('answered', NOW)]),
      replayableUpToTheirAsk(
        [wentOn('corrected'), wentOn('answered')],
        new Set(['corrected']),
        SIDES,
      ),
      SIDES,
      NOW,
    );

    expect(added(changes)).toEqual(['corrected']);
    expect(removed(changes)).toEqual(['answered']);
  });
});
