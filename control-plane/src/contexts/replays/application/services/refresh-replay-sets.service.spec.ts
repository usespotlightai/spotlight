import {
  FakeSuppliers,
  InMemoryReplays,
  refreshingFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import {
  KEPT_RUN_MAX_AGE_MS,
  REPLAY_SET_SIZE,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { aSet, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { MOST_PATTERN_ENTRIES } from '@replays/domain/services/pattern-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(4);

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
