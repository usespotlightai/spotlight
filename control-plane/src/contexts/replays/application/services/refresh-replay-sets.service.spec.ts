import {
  FakeJudgedRuns,
  FakePulledChanges,
  FakeSuppliers,
  InMemoryReplays,
  refreshingFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import {
  KEPT_RUN_MAX_AGE_MS,
  REPLAY_SET_SIZE,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import {
  aSearch,
  aSet,
  NOW,
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { MOST_PATTERN_ENTRIES } from '@replays/domain/services/pattern-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(4);

const LAST_REFRESHED_LONG_AGO = ReplaySet.rehydrate({
  id: SET.id,
  station: SET.station,
  entries: SET.entries,
  createdAt: NOW,
  refreshedAt: new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000),
  lastRefresh: null,
  failedRefreshes: null,
  stationGoneAt: null,
  dropped: [],
  version: 0,
});

const runOf = (task: string, endedAt = NOW) => ({
  runId: RunId.of(`run_of_${task}`),
  taskId: TaskId.of(task),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  sentBackOnly: false,
  replyToFirstAsk: null,
  endedAt,
});

const allAccepted = (suppliers: FakeSuppliers): void => {
  for (const { runId } of suppliers.trialableRuns.recent) {
    suppliers.insights.acceptedLater.set(
      runId.value,
      `accepted_${runId.value}`,
    );
  }
};

describe('RefreshReplaySets', () => {
  describe('after a search was asked for, which goes by recent answers', () => {
    // The scheduled search holds the set as another is asked for and refused, so the ask reads the runs and leaves the set as it is.
    const askedDuringScheduled = async (task: string) => {
      const memory = new InMemoryReplays();
      const suppliers = new FakeSuppliers();
      const judged = new FakeJudgedRuns();
      const refreshing = refreshingFor(
        memory,
        suppliers,
        suppliers.insights,
        new FakePulledChanges(),
        judged,
      );

      await memory.setRepository.add(
        withAcceptedChanges(suppliers.insights, LAST_REFRESHED_LONG_AGO),
      );
      suppliers.trialableRuns.recent = [runOf(task)];
      allAccepted(suppliers);
      await memory.searchRepository.add(aSearch());
      await refreshing.refreshedWithout(
        SET.id,
        [TaskId.of(task)],
        SEARCH_ID,
        'recent',
      );
      memory.searches.clear();

      return { memory, judged, refreshing };
    };

    it('asks the runs people accepted again at the daily refresh', async () => {
      const { memory, judged, refreshing } =
        await askedDuringScheduled('task_new');
      const [entry] = SET.entries;
      const accepted = `accepted_${entry.runId.value}`;

      judged.unchanged.add(accepted);
      judged.handovers.set(accepted, {
        note: 'Ready for review.',
        to: { kind: 'onward' },
      });
      await refreshing.processDue();

      expect(
        memory.sets.get(SET.id.value)?.referenceOf(entry.runId)?.question,
      ).toBe('handover');
    });

    it('names no task as one to take in whose accepted run gives the judge nothing by now', async () => {
      const { judged, refreshing } = await askedDuringScheduled('task_fresh');
      const takeable = async () =>
        (await refreshing.takeableTasks(SET.id, [TaskId.of('task_fresh')])).map(
          (each) => each.value,
        );

      expect(await takeable()).toEqual(['task_fresh']);
      judged.unchanged.add('accepted_run_of_task_fresh');
      expect(await takeable()).toEqual([]);
    });
  });

  it('names the tasks a set could take in once it has room: none whose run is too old, no longer replayable, or was dropped from the set', async () => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const [dropped] = SET.entries;

    await memory.setRepository.add(
      SET.drop(dropped.runId, NOW, SetUsers.none()),
    );
    suppliers.trialableRuns.recent = [
      runOf('task_fresh'),
      runOf('task_old', new Date(NOW.getTime() - 2 * KEPT_RUN_MAX_AGE_MS)),
      { ...runOf('task_unreplayable'), unreplayableReason: 'archive-gone' },
      { ...runOf('task_dropped'), runId: dropped.runId },
    ];
    allAccepted(suppliers);

    expect(
      await refreshingFor(memory, suppliers).takeableTasks(
        SET.id,
        ['fresh', 'old', 'unreplayable', 'dropped', 'never_ran'].map((each) =>
          TaskId.of(`task_${each}`),
        ),
      ),
    ).toEqual([TaskId.of('task_fresh')]);
  });

  it('names no task the set holds already, and none beyond the pattern’s half of the set', async () => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const full = aSet(REPLAY_SET_SIZE);
    const newcomers = ['new_1', 'new_2'].map((each) => TaskId.of(each));
    const named = (held: number) =>
      refreshingFor(memory, suppliers).takeableTasks(full.id, [
        ...full.entries.slice(0, held).map((each) => each.taskId),
        ...newcomers,
      ]);

    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, full),
    );
    suppliers.trialableRuns.recent = newcomers.map((each) => runOf(each.value));
    allAccepted(suppliers);

    expect(await named(MOST_PATTERN_ENTRIES - 1)).toEqual([TaskId.of('new_1')]);
    expect(await named(MOST_PATTERN_ENTRIES)).toEqual([]);
  });
});
