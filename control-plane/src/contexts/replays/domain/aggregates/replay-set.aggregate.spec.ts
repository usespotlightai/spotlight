import {
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplaySetCreated } from '@replays/domain/events/replay-set-created.event';
import { ReplaySetDeleted } from '@replays/domain/events/replay-set-deleted.event';
import { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import { ReplaySetStationGone } from '@replays/domain/events/replay-set-station-gone.event';
import { ReplaySetEntryDroppedError } from '@replays/domain/exceptions/replay-set-entry-dropped.error';
import { ReplaySetEntryElsewhereError } from '@replays/domain/exceptions/replay-set-entry-elsewhere.error';
import { ReplaySetEntryTakenError } from '@replays/domain/exceptions/replay-set-entry-taken.error';
import { ReplaySetEntryUnreferencedError } from '@replays/domain/exceptions/replay-set-entry-unreferenced.error';
import { ReplaySetFullError } from '@replays/domain/exceptions/replay-set-full.error';
import { ReplaySetInUseError } from '@replays/domain/exceptions/replay-set-in-use.error';
import { ReplaySetStationGoneError } from '@replays/domain/exceptions/replay-set-station-gone.error';
import { UnknownReplaySetEntryError } from '@replays/domain/exceptions/unknown-replay-set-entry.error';
import { UnreplayableEntryError } from '@replays/domain/exceptions/unreplayable-entry.error';
import { aSet, NOW, STATION, sha256 } from '@replays/domain/replays.fake-spec';
import {
  acceptedOf,
  referenced,
} from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const LATER = new Date(NOW.getTime() + 60_000);

const replayable = (
  run: string,
  stationId = STATION.stationId,
): Replayable => ({
  runId: RunId.of(run),
  taskId: TaskId.of(`task_of_${run}`),
  stationId,
  unreplayableReason: null,
  reason: null,
  endedAt: NOW,
});

const adding = (...runs: Replayable[]) => referenced({ add: runs, remove: [] });

const IN_USE = SetUsers.of({
  searches: [{ isActive: true }],
  replays: [],
  checks: [],
});

const errorOf = (make: () => unknown): unknown => {
  try {
    make();
  } catch (error) {
    return error;
  }
  throw new Error('was not rejected');
};

describe('ReplaySet', () => {
  it('is kept empty at its station until its first refresh, and records that it was created', () => {
    const set = ReplaySet.create({
      id: ReplaySetId.of('set_1'),
      station: STATION,
      at: NOW,
    });

    expect(set.entries).toEqual([]);
    expect(set.refreshedAt).toBeNull();
    expect(set.lastRefresh).toBeNull();
    expect(set.pullEvents()).toEqual([
      new ReplaySetCreated(set.id, STATION.workspaceId),
    ]);
  });

  it('refuses to load a stored set that holds a task twice or more runs than it keeps', () => {
    const set = aSet(2);
    const stored = {
      id: set.id,
      station: set.station,
      createdAt: NOW,
      refreshedAt: NOW,
      lastRefresh: null,
      failedRefreshes: null,
      stationGoneAt: null,
      dropped: [],
      version: 1,
    };
    const entryOf = (run: string, task: string) =>
      ReplaySetEntry.of({
        runId: RunId.of(run),
        taskId: TaskId.of(task),
        endedAt: NOW,
        addedAt: NOW,
        reference: acceptedOf(RunId.of(run)),
      });

    expect(() =>
      ReplaySet.rehydrate({
        ...stored,
        entries: [entryOf('run_1', 'task_1'), entryOf('run_2', 'task_1')],
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ReplaySet.rehydrate({
        ...stored,
        entries: Array.from({ length: REPLAY_SET_SIZE + 1 }, (_, at) =>
          entryOf(`run_${at}`, `task_${at}`),
        ),
      }),
    ).toThrow(InconsistentStateError);
    expect(
      ReplaySet.rehydrate({ ...stored, entries: set.entries }).entries,
    ).toHaveLength(2);
    expect(() =>
      ReplaySet.rehydrate({
        ...stored,
        entries: set.entries,
        dropped: [{ runId: RunId.of('original_0'), at: NOW }],
      }),
    ).toThrow(InconsistentStateError);
  });

  describe('dropping a run', () => {
    it('takes it out, remembers it and says its runs changed', () => {
      const set = aSet(2);
      set.pullEvents();

      const dropped = set.drop(RunId.of('original_0'), LATER, SetUsers.none());

      expect(dropped.runs.map((each) => each.value)).toEqual(['original_1']);
      expect(dropped.wasDropped(RunId.of('original_0'))).toBe(true);
      expect(dropped.dropped).toEqual([
        { runId: RunId.of('original_0'), at: LATER },
      ]);
      expect(dropped.pullEvents()).toEqual([
        new ReplaySetEntriesChanged(
          set.id,
          STATION.workspaceId,
          STATION.lineId,
          STATION.stationId,
          true,
        ),
      ]);
    });

    it('counts as a change of its runs, so a reading from before it is not reused (R11-P3-31)', () => {
      const set = aSet(2);

      expect(set.changedAt.getTime()).toBeLessThan(LATER.getTime());
      expect(
        set.drop(RunId.of('original_0'), LATER, SetUsers.none()).changedAt,
      ).toEqual(LATER);
    });

    it('forgets runs it dropped longer ago than any refresh would take them back', () => {
      const later = new Date(NOW.getTime() + 91 * 24 * 60 * 60 * 1_000);
      const dropped = aSet(2)
        .drop(RunId.of('original_0'), NOW, SetUsers.none())
        .drop(RunId.of('original_1'), later, SetUsers.none());

      expect(dropped.dropped).toEqual([
        { runId: RunId.of('original_1'), at: later },
      ]);
    });

    it('never takes the run in again', () => {
      const dropped = aSet()
        .refresh(adding(replayable('run_1')), NOW, SetUsers.none())
        .drop(RunId.of('run_1'), LATER, SetUsers.none());

      expect(
        errorOf(() =>
          dropped.refresh(adding(replayable('run_1')), LATER, SetUsers.none()),
        ),
      ).toBeInstanceOf(ReplaySetEntryDroppedError);
    });

    it('is refused for a run it does not hold, while in use, or once its station is gone', () => {
      expect(() =>
        aSet(1).drop(RunId.of('run_9'), LATER, SetUsers.none()),
      ).toThrow(UnknownReplaySetEntryError);
      expect(() => aSet(1).drop(RunId.of('original_0'), LATER, IN_USE)).toThrow(
        ReplaySetInUseError,
      );
      expect(() =>
        aSet(1)
          .stationLeft(NOW)
          .drop(RunId.of('original_0'), LATER, SetUsers.none()),
      ).toThrow(ReplaySetStationGoneError);
    });
  });

  describe('refreshed', () => {
    it('adds and removes runs, records the refresh and says its runs changed', () => {
      const set = aSet(2);
      set.pullEvents();

      const refreshed = set.refresh(
        referenced({
          add: [replayable('run_1')],
          remove: [RunId.of('original_0')],
        }),
        LATER,
        SetUsers.none(),
      );

      expect(refreshed.runs.map((each) => each.value)).toEqual([
        'original_1',
        'run_1',
      ]);
      expect(refreshed.entries[1]?.addedAt).toEqual(LATER);
      expect(refreshed.refreshedAt).toEqual(LATER);
      expect(refreshed.lastRefresh?.at).toEqual(LATER);
      expect(refreshed.lastRefresh?.added.map((each) => each.value)).toEqual([
        'run_1',
      ]);
      expect(refreshed.lastRefresh?.removed.map((each) => each.value)).toEqual([
        'original_0',
      ]);
      expect(refreshed.pullEvents()).toEqual([
        new ReplaySetEntriesChanged(
          set.id,
          set.workspaceId,
          STATION.lineId,
          STATION.stationId,
          false,
        ),
      ]);
    });

    it('pins each run to the accepted change it had when added, and keeps that pin through later refreshes', () => {
      const set = aSet().refresh(
        adding(replayable('run_1')),
        NOW,
        SetUsers.none(),
      );
      const pushed = AcceptedReference.of({
        run: RunId.of('accepted_run_1'),
        stacks: ['cs_fix'],
      });

      const refreshed = set.refresh(
        { add: [], remove: [], references: new Map([['run_1', pushed]]) },
        LATER,
        SetUsers.none(),
      );

      expect(set.referenceOf(RunId.of('run_1'))).toEqual(
        acceptedOf(RunId.of('run_1')),
      );
      expect(refreshed.referenceOf(RunId.of('run_1'))).toEqual(
        acceptedOf(RunId.of('run_1')),
      );
      expect(refreshed.referenceOf(RunId.of('run_2'))).toBeUndefined();
    });

    it('asks a kept run the question its own pinned reference gives now, though a fresh reference pins other stacks', () => {
      const set = aSet().refresh(
        adding(replayable('run_1'), replayable('run_2')),
        NOW,
        SetUsers.none(),
      );
      set.pullEvents();
      const pinned = set.referenceOf(RunId.of('run_1'));

      const asked = set.askedAs(
        new Map([
          [
            'run_1',
            AcceptedReference.of({
              run: RunId.of('accepted_run_1'),
              stacks: pinned?.stacks ?? [],
              question: 'handover',
            }),
          ],
          ['run_2', null],
        ]),
      );

      expect(asked.referenceOf(RunId.of('run_1'))?.question).toBe('handover');
      expect(asked.referenceOf(RunId.of('run_1'))?.stacks).toEqual(
        pinned?.stacks,
      );
      expect(asked.referenceOf(RunId.of('run_2'))?.question).toBeNull();
      expect(asked.digestOfEntries(sha256)).toEqual(
        set.digestOfEntries(sha256),
      );
      expect(asked.pullEvents()).toEqual([]);
      expect(set.askedAs(new Map())).toBe(set);
    });

    it('learns which question the judge asks of a kept run, without repinning it or saying its runs changed (R10)', () => {
      const set = aSet().refresh(
        adding(replayable('run_1'), replayable('run_2')),
        NOW,
        SetUsers.none(),
      );
      set.pullEvents();
      const askedOn = (run: string, question: 'change' | 'handover') =>
        AcceptedReference.of({
          run: RunId.of(`accepted_${run}`),
          stacks: [],
          question,
        });

      expect(set.referenceOf(RunId.of('run_1'))?.question).toBeNull();
      expect(set.referenceQuestion).toBe('change');

      const refreshed = set.refresh(
        {
          add: [],
          remove: [],
          references: new Map([
            ['run_1', askedOn('run_1', 'handover')],
            ['run_2', askedOn('run_2', 'change')],
          ]),
        },
        LATER,
        SetUsers.none(),
      );

      expect(refreshed.referenceOf(RunId.of('run_1'))?.question).toBe(
        'handover',
      );
      expect(refreshed.referenceOf(RunId.of('run_2'))?.question).toBe('change');
      expect(refreshed.referenceQuestion).toBe('handover');
      expect(refreshed.digestOfEntries(sha256)).toEqual(
        set.digestOfEntries(sha256),
      );
      expect(refreshed.lastRefresh).toBe(set.lastRefresh);
      expect(refreshed.pullEvents()).toEqual([]);
    });

    it('refuses to add a run with no accepted change to compare with', () => {
      expect(() =>
        aSet().refresh(
          { add: [replayable('run_1')], remove: [], references: new Map() },
          NOW,
          SetUsers.none(),
        ),
      ).toThrow(ReplaySetEntryUnreferencedError);
    });

    it('notes the time of a refresh that changes nothing, but keeps the last change', () => {
      const set = aSet(1);
      set.pullEvents();
      const before = set.lastRefresh;

      const refreshed = set.refresh(adding(), LATER, SetUsers.none());

      expect(refreshed.refreshedAt).toEqual(LATER);
      expect(refreshed.lastRefresh).toBe(before);
      expect(refreshed.runs).toEqual(set.runs);
      expect(refreshed.pullEvents()).toEqual([]);
    });

    it('keeps a run it gives up and takes in again on the same pin as it was, and raises nothing for it (R11 replay stall)', () => {
      const set = aSet().refresh(
        adding(replayable('run_1'), replayable('run_2')),
        NOW,
        SetUsers.none(),
      );
      set.pullEvents();
      const back = referenced({
        add: [replayable('run_1')],
        remove: [RunId.of('run_1')],
      });

      const refreshed = set.refresh(back, LATER, SetUsers.none());

      expect(refreshed.entries).toEqual(set.entries);
      expect(refreshed.lastRefresh).toBe(set.lastRefresh);
      expect(refreshed.pullEvents()).toEqual([]);

      const repinned = set.refresh(
        {
          ...back,
          references: new Map([
            ['run_1', acceptedOf(RunId.of('run_1'), ['stack_later'])],
          ]),
        },
        LATER,
        SetUsers.none(),
      );

      expect(repinned.pullEvents()).toHaveLength(1);
      expect(repinned.lastRefresh?.added).toEqual([RunId.of('run_1')]);
    });

    it('is refused while a search, a replay or a check uses it', () => {
      expect(() =>
        aSet(1).refresh(adding(replayable('run_1')), LATER, IN_USE),
      ).toThrow(ReplaySetInUseError);
    });

    it('is refused once its station is gone', () => {
      expect(() =>
        aSet(1).stationLeft(NOW).refresh(adding(), LATER, SetUsers.none()),
      ).toThrow(ReplaySetStationGoneError);
    });

    it('rejects a run or a task it contains already', () => {
      const set = aSet().refresh(
        adding(replayable('run_1')),
        NOW,
        SetUsers.none(),
      );

      expect(() =>
        set.refresh(adding(replayable('run_1')), LATER, SetUsers.none()),
      ).toThrow(ReplaySetEntryTakenError);
      expect(() =>
        set.refresh(
          adding({
            ...replayable('run_2'),
            taskId: TaskId.of('task_of_run_1'),
          }),
          LATER,
          SetUsers.none(),
        ),
      ).toThrow(ReplaySetEntryTakenError);
      expect(() =>
        aSet().refresh(
          adding(replayable('run_1'), replayable('run_1')),
          LATER,
          SetUsers.none(),
        ),
      ).toThrow(ReplaySetEntryTakenError);
    });

    it('takes a newer run of a task whose older run it lets go in the same refresh', () => {
      const set = aSet().refresh(
        adding(replayable('run_1')),
        NOW,
        SetUsers.none(),
      );

      const refreshed = set.refresh(
        referenced({
          add: [{ ...replayable('run_2'), taskId: TaskId.of('task_of_run_1') }],
          remove: [RunId.of('run_1')],
        }),
        LATER,
        SetUsers.none(),
      );

      expect(refreshed.runs.map((each) => each.value)).toEqual(['run_2']);
    });

    it(`contains at most ${REPLAY_SET_SIZE} runs`, () => {
      const full = aSet(REPLAY_SET_SIZE);

      expect(full.entries).toHaveLength(REPLAY_SET_SIZE);
      expect(() =>
        full.refresh(adding(replayable('one_more')), LATER, SetUsers.none()),
      ).toThrow(ReplaySetFullError);
    });

    it('rejects a run of another station', () => {
      expect(() =>
        aSet().refresh(
          adding(replayable('run_1', StationId.of('station_ship'))),
          NOW,
          SetUsers.none(),
        ),
      ).toThrow(ReplaySetEntryElsewhereError);
    });

    it('rejects a run that cannot be replayed, with the reason Work returned', () => {
      const error = errorOf(() =>
        aSet().refresh(
          adding({
            ...replayable('run_1'),
            unreplayableReason: 'no-starting-point',
            reason: 'It never reported a starting point.',
          }),
          NOW,
          SetUsers.none(),
        ),
      );

      expect(error).toBeInstanceOf(UnreplayableEntryError);
      if (!(error instanceof UnreplayableEntryError)) {
        throw new Error('expected UnreplayableEntryError');
      }
      expect(error.unreplayableReason).toBe('no-starting-point');
    });

    it('rejects a run that worked no task', () => {
      expect(() =>
        aSet().refresh(
          adding({ ...replayable('run_1'), taskId: null }),
          NOW,
          SetUsers.none(),
        ),
      ).toThrow(UnreplayableEntryError);
    });

    it('rejects removing a run it never contained', () => {
      expect(() =>
        aSet(1).refresh(
          referenced({ add: [], remove: [RunId.of('run_9')] }),
          LATER,
          SetUsers.none(),
        ),
      ).toThrow(UnknownReplaySetEntryError);
    });
  });

  it('is deleted, saying so', () => {
    const set = aSet(1);
    set.pullEvents();

    const deleted = set.delete();

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.pullEvents()).toEqual([
      new ReplaySetDeleted(set.id, set.workspaceId),
    ]);
  });

  it('has runs to replay only while it holds runs at its station', () => {
    expect(aSet(1).hasRunsToReplay).toBe(true);
    expect(aSet(0).hasRunsToReplay).toBe(false);
    expect(aSet(1).stationLeft(NOW).hasRunsToReplay).toBe(false);
  });

  it('digests its runs with the change each is pinned to, so a re-pin of the same runs reads as another set', () => {
    const digest = (set: ReplaySet) => set.digestOfEntries(sha256);
    const set = aSet().refresh(
      adding(replayable('run_1')),
      NOW,
      SetUsers.none(),
    );
    const repinned = set.refresh(
      {
        add: [replayable('run_1')],
        remove: [RunId.of('run_1')],
        references: new Map([
          ['run_1', acceptedOf(RunId.of('run_1'), ['cs_fix'])],
        ]),
      },
      LATER,
      SetUsers.none(),
    );

    expect(repinned.runs).toEqual(set.runs);
    expect(digest(repinned)).not.toBe(digest(set));
    expect(digest(set.refresh(adding(), LATER, SetUsers.none()))).toBe(
      digest(set),
    );
    expect(
      digest(
        repinned.refresh(
          {
            add: [replayable('run_1')],
            remove: [RunId.of('run_1')],
            references: new Map([
              ['run_1', acceptedOf(RunId.of('run_1'), ['cs_two', 'cs_fix'])],
            ]),
          },
          LATER,
          SetUsers.none(),
        ),
      ),
    ).toBe(
      digest(
        repinned.refresh(
          {
            add: [replayable('run_1')],
            remove: [RunId.of('run_1')],
            references: new Map([
              ['run_1', acceptedOf(RunId.of('run_1'), ['cs_fix', 'cs_two'])],
            ]),
          },
          LATER,
          SetUsers.none(),
        ),
      ),
    );
  });

  it('notes once that its station is gone', () => {
    const set = aSet(1);
    set.pullEvents();

    const left = set.stationLeft(NOW);

    expect(left.isAtGoneStation).toBe(true);
    expect(left.stationLeft(NOW)).toBe(left);
    expect(left.pullEvents()).toEqual([
      new ReplaySetStationGone(set.id, set.workspaceId),
    ]);
    expect(left.delete().isDeleted).toBe(true);
  });

  it('names itself as the holder of the archives its runs started from', () => {
    expect(aSet().holder).toBe('replay-set:set_1');
  });
});
