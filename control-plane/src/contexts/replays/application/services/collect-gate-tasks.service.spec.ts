import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import {
  IDS,
  InMemoryReplays,
  QUIET,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { aSet, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(4);

const DAY_MS = 24 * 60 * 60 * 1000;

// It needs two tasks and found two, of which the set holds the first.
const GATE = SearchGate.of({ needed: 2, waitDays: 21 })
  .frozenAt(NOW)
  .found(
    ['task_1', 'task_gone'].map((task) => ({
      taskId: TaskId.of(task),
      runId: RunId.of(`run_of_${task}`),
      at: NOW,
    })),
  );

const lookedAt = async (
  days: number,
  refreshed: boolean,
  couldTakeIn: readonly string[] = [],
  meanwhile: (sets: InMemoryReplays['sets']) => void = () => {},
  // The set as it is before the gate takes its lock.
  unlocked: ReplaySet = SET,
  lockedVersion = 1,
) => {
  const memory = new InMemoryReplays();
  const saved: string[] = [];

  await memory.setRepository.add(SET);

  const search: Search = partial<Search>({
    id: SearchId.of('search_1'),
    version: 1,
    setId: SET.id,
    station: STATION,
    workspaceId: STATION.workspaceId,
    aim: null,
    gate: GATE,
    gateProbeTasks: null,
    waitsForGateTasks: true,
    gateTimedOut: (at, replayable) =>
      GATE.timedOut(at, replayable) ? partial<Search>({}) : search,
  });

  await new CollectGateTasks(
    partial<SearchRepository>({
      waiting: async () => [search],
      find: async () => search,
      locked: async () =>
        lockedVersion === search.version
          ? search
          : partial<Search>({ ...search, version: lockedVersion }),
      activeAtStation: async () => null,
      save: async () => {
        saved.push('gave up');
      },
    }),
    { ...memory.setRepository, find: async () => unlocked },
    memory.replayRepository,
    partial<SignalledReplays>({}),
    partial<TrialableRunsPort>({}),
    partial<AcceptedChanges>({}),
    partial<InsightsPort>({}),
    partial<PatternSignalsPort>({}),
    partial<RefreshReplaySets>({
      refreshBefore: async () => refreshed,
      takeableTasks: async (_set, wanted) => {
        const answer = wanted.filter((each) =>
          couldTakeIn.includes(each.value),
        );

        meanwhile(memory.sets);
        return answer;
      },
    }),
    IDS,
    {
      now: () => new Date(NOW.getTime() + days * DAY_MS),
      sleep: async () => {},
    },
    TRANSACTION,
    QUIET,
  ).lookNow();

  return saved;
};

describe('CollectGateTasks', () => {
  it('gives up at the deadline when too few of the tasks it found are left in the refreshed replay set', async () => {
    expect(await lookedAt(20, true)).toEqual([]);
    expect(await lookedAt(22, true)).toEqual(['gave up']);
  });

  it('waits on past the deadline while the refreshed set has no room yet for a task that can still be replayed', async () => {
    expect(await lookedAt(22, true, ['task_gone'])).toEqual([]);
  });

  it('leaves it to the next look when the replay set changed after it was asked what it could still take in', async () => {
    const changed = partial<ReplaySet>({
      version: SET.version + 1,
      entries: SET.entries,
    });

    expect(
      await lookedAt(22, true, [], (sets) => sets.set(SET.id.value, changed)),
    ).toEqual([]);
  });

  it('leaves it to the next look when the set lost a task it held when the gate looked', async () => {
    const full = partial<ReplaySet>({
      version: SET.version + 1,
      entries: [
        ...SET.entries,
        partial<ReplaySet['entries'][number]>({
          taskId: TaskId.of('task_gone'),
          runId: RunId.of('run_of_task_gone'),
        }),
      ],
    });

    expect(await lookedAt(22, true, [], () => {}, full)).toEqual([]);
  });

  it('leaves it to the next look when the search changed after the set was asked what it could still take in', async () => {
    expect(await lookedAt(22, true, [], () => {}, SET, 2)).toEqual([]);
  });

  it('waits on past the deadline while the replay set could not take its tasks in yet', async () => {
    expect(await lookedAt(22, false)).toEqual([]);
  });
});
