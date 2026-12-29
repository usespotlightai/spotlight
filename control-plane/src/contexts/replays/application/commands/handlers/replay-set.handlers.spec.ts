import { DropReplaySetEntryCommand } from '@replays/application/commands/drop-replay-set-entry.command';
import { DropReplaySetEntryHandler } from '@replays/application/commands/handlers/drop-replay-set-entry.handler';
import { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { KeepReplaySets } from '@replays/application/services/keep-replay-sets.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { ReplaySetViews } from '@replays/application/services/replay-set-views.service';
import {
  accessFor,
  ACTOR,
  acceptedChangesFor,
  FakeJudgedRuns,
  FakePulledChanges,
  CLOCK,
  FakeInsights,
  FakeSuppliers,
  IDS,
  InMemoryChecks,
  InMemoryReplays,
  peopleWho,
  QUIET,
  STATION_VIEW,
  TRANSACTION,
  usageFor,
} from '@replays/application/services/replays.fake-spec';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import {
  REPLAY_SET_SIZE,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import { ReplaySetInUseError } from '@replays/domain/exceptions/replay-set-in-use.error';
import {
  aCheck,
  aReplay,
  aSearch,
  aSet,
  BY,
  NOW,
  replayFor,
  SEARCH_ID,
  STATION,
  slots,
} from '@replays/domain/replays.fake-spec';
import { refreshCutoff } from '@replays/domain/services/replay-set-refresh';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let insights: FakeInsights;
let checks: InMemoryChecks;

const DAY_MS = 24 * 60 * 60 * 1_000;

const _errorOf = async (call: Promise<unknown>) =>
  call.then(
    () => {
      throw new Error('it was allowed');
    },
    (error: unknown) => {
      if (error instanceof ApplicationError) {
        return error.kind;
      }
      throw error;
    },
  );

const unaccepted = (run: string, task = `task_of_${run}`) => ({
  runId: RunId.of(run),
  taskId: TaskId.of(task),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  sentBackOnly: false,
  replyToFirstAsk: null,
  title: `Title of ${run}`,
  state: 'completed',
  endedAt: NOW,
  origin: null,
});

const recent = (run: string, task = `task_of_${run}`) => {
  insights.acceptedLater.set(run, `accepted_${run}`);

  return unaccepted(run, task);
};

const keeping = (people = peopleWho(true)) =>
  new KeepReplaySets(
    memory.setRepository,
    memory.scheduleRepository,
    suppliers.lines,
    people,
    IDS,
    CLOCK,
  );

const refreshing = (
  pulled = new FakePulledChanges(),
  judged = new FakeJudgedRuns(),
  transaction: TransactionPort = TRANSACTION,
) =>
  new RefreshReplaySets(
    memory.setRepository,
    memory.searchRepository,
    usageFor(memory, checks),
    suppliers.trialableRuns,
    insights,
    acceptedChangesFor(insights, pulled, judged),
    new UncorrectedRuns(insights, suppliers.corrections),
    new CorrectedAtTheirAsk(suppliers.trialableRuns, suppliers.corrections),
    CLOCK,
    transaction,
    QUIET,
  );

// As a row lock does: one transaction at a time, each reading what the one before it saved.
const oneAtATime = (): TransactionPort => {
  let last: Promise<unknown> = Promise.resolve();

  return {
    inTransaction: <T>(work: () => Promise<T>): Promise<T> => {
      const next = last.then(work, work);
      last = next.catch(() => undefined);

      return next;
    },
  };
};

const runsOfSet = () =>
  memory.sets.get('set_1')?.runs.map((each) => each.value);

const stateOf = (set: ReplaySet) => ({
  id: set.id,
  station: set.station,
  entries: set.entries,
  createdAt: set.createdAt,
  refreshedAt: set.refreshedAt,
  lastRefresh: set.lastRefresh,
  failedRefreshes: set.failedRefreshes,
  stationGoneAt: set.stationGoneAt,
  dropped: set.dropped,
  version: set.version,
});

const unrefreshed = (refreshedAt: Date | null = null) =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of('set_1'),
    station: STATION,
    entries: [],
    createdAt: NOW,
    refreshedAt,
    lastRefresh: null,
    failedRefreshes: null,
    stationGoneAt: null,
    dropped: [],
    version: 0,
  });

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  insights = new FakeInsights(suppliers.corrections);
  checks = new InMemoryChecks(memory.events);
});

describe('KeepReplaySets', () => {
  it('keeps an empty set for a station once a run of it ends', async () => {
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );

    const [kept] = memory.sets.values();

    expect(kept.station).toEqual({
      workspaceId: STATION_VIEW.workspaceId,
      teamId: STATION_VIEW.teamId,
      lineId: STATION_VIEW.lineId,
      stationId: STATION_VIEW.stationId,
    });
    expect(kept.entries).toEqual([]);
    expect(kept.refreshedAt).toBeNull();
  });

  it('keeps one set for a station, however many of its runs end', async () => {
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );

    expect(memory.sets.size).toBe(1);
  });

  it('schedules automatic searches of a created set, due at once, once', async () => {
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );
    expect(memory.schedules.size).toBe(0);

    const [created] = memory.sets.values();
    await keeping().onSetCreated(created.id);
    expect(memory.schedules.size).toBe(1);

    memory.schedules.clear();
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      false,
    );

    const [set] = memory.sets.values();
    const [schedule] = memory.schedules.values();

    expect(memory.schedules.size).toBe(1);
    expect(schedule.setId).toEqual(set.id);
    expect(schedule.checkAfter).toEqual(NOW);
    expect(schedule.searchedTasks).toEqual([]);
  });

  it('keeps no set for a run without a station, at a station Work does not know, in another workspace, or driven by a person', async () => {
    await keeping().onRunEnded(null, STATION.workspaceId, false);
    await keeping().onRunEnded('station_gone', STATION.workspaceId, false);
    await keeping().onRunEnded(
      STATION.stationId.value,
      WorkspaceId.of('elsewhere'),
      false,
    );
    await keeping().onRunEnded(
      STATION.stationId.value,
      STATION.workspaceId,
      true,
    );

    expect(memory.sets.size).toBe(0);
  });

  it('keeps no set for a station whose team is gone', async () => {
    await keeping({
      ...peopleWho(true),
      teamKey: async () => null,
    }).onRunEnded(STATION.stationId.value, STATION.workspaceId, false);

    expect(memory.sets.size).toBe(0);
    expect(memory.schedules.size).toBe(0);
  });
});

describe('RefreshReplaySets', () => {
  it('fills a set that was never refreshed from its station’s recent runs', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_2'), recent('run_1')];

    await refreshing().processDue();

    const set = memory.sets.get('set_1');

    expect(runsOfSet()).toEqual(['run_2', 'run_1']);
    expect(set?.refreshedAt).toEqual(NOW);
    expect(set?.lastRefresh?.added.map((each) => each.value)).toEqual([
      'run_2',
      'run_1',
    ]);
    expect(memory.events).toEqual([
      new ReplaySetEntriesChanged(
        ReplaySetId.of('set_1'),
        STATION.workspaceId,
        STATION.lineId,
        STATION.stationId,
        true,
      ),
    ]);
  });

  it('takes the station’s first run of a task, not the send-back or rebase round after it (DOP-60)', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [
      recent('rebase_round', 'task_a'),
      recent('send_back_round', 'task_a'),
      recent('first_of_a', 'task_a'),
      recent('retry_round', 'task_b'),
    ];
    insights.laterRuns.set('rebase_round', 3);
    insights.laterRuns.set('send_back_round', 2);
    insights.laterRuns.set('retry_round', 2);

    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['first_of_a']);
  });

  it('takes a first run whose first ask a reply corrected, on the sent-back side, but not one whose reply answered it or corrected a later ask (R10-18)', async () => {
    await memory.setRepository.add(unrefreshed());
    // Each went on in the same run after a reply at note 1, and people accepted that run.
    const wentOn = (run: string) => {
      insights.acceptedLater.set(run, run);

      return {
        ...unaccepted(run),
        unreplayableReason: 'asked-a-person' as const,
        reason:
          'It went on with a person’s answer, which a replay cannot give.',
        sentBackOnly: true,
        replyToFirstAsk: 1,
      };
    };

    suppliers.trialableRuns.recent = [
      wentOn('corrected_at_ask'),
      wentOn('answered'),
      wentOn('corrected_later'),
      recent('accepted'),
    ];
    suppliers.corrections.replies.set('corrected_at_ask', [1]);
    suppliers.corrections.replies.set('corrected_later', [3]);

    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['corrected_at_ask', 'accepted']);
  });

  it('keeps the few first runs people accepted at a station that sends most back, so a calibration reads both sides (DOP-61)', async () => {
    await memory.setRepository.add(unrefreshed());
    const sentBack = Array.from({ length: 33 }, (_, at) => {
      insights.sentBack.add(`sent_back_${at}`);

      return recent(`sent_back_${at}`);
    });
    // Accepted as they left the station, but unlabelled: insights gives them no outcome.
    const accepted = ['accepted_0', 'accepted_1'].map((run) => {
      insights.acceptedLater.set(run, run);

      return unaccepted(run);
    });

    suppliers.trialableRuns.recent = [...sentBack, ...accepted];

    await refreshing().processDue();

    expect(runsOfSet()).toHaveLength(30);
    expect(runsOfSet()).toEqual(
      expect.arrayContaining(['accepted_0', 'accepted_1']),
    );
  });

  it('leaves out a recent run whose task has no accepted change to compare with', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [unaccepted('run_2'), recent('run_1')];

    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('leaves a full set refreshed in the last 7 days, and refreshes an older one', async () => {
    suppliers.trialableRuns.recent = [recent('run_1')];
    await memory.setRepository.add(
      ReplaySet.rehydrate({
        ...stateOf(aSet(REPLAY_SET_SIZE)),
        refreshedAt: new Date(NOW.getTime() - 6 * DAY_MS),
      }),
    );

    await refreshing().processDue();

    expect(runsOfSet()).toHaveLength(REPLAY_SET_SIZE);
    expect(memory.sets.get('set_1')?.refreshedAt).toEqual(
      new Date(NOW.getTime() - 6 * DAY_MS),
    );
  });

  it('takes in, within 15 minutes, a task merged since a set that is not full was refreshed', async () => {
    suppliers.trialableRuns.recent = [recent('run_1')];
    await memory.setRepository.add(unrefreshed(NOW));

    await refreshing().processDue();

    expect(runsOfSet()).toEqual([]);

    await memory.setRepository.save(
      unrefreshed(new Date(NOW.getTime() - 16 * 60_000)),
    );
    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('leaves a set another tick refreshed since it was found due', async () => {
    const fresh = unrefreshed(NOW);
    await memory.setRepository.add(fresh);
    suppliers.trialableRuns.recent = [recent('run_1')];
    const repository = {
      ...memory.setRepository,
      dueForRefresh: async () => [fresh],
    };

    await new RefreshReplaySets(
      repository,
      memory.searchRepository,
      usageFor(memory, checks),
      suppliers.trialableRuns,
      insights,
      acceptedChangesFor(insights),
      new UncorrectedRuns(insights, suppliers.corrections),
      new CorrectedAtTheirAsk(suppliers.trialableRuns, suppliers.corrections),
      CLOCK,
      TRANSACTION,
      QUIET,
    ).processDue();

    expect(runsOfSet()).toEqual([]);
  });

  it('skips a set a search uses, and refreshes it on a later tick', async () => {
    const set = unrefreshed();
    await memory.setRepository.add(set);
    await memory.searchRepository.add(aSearch({ set: aSet(10) }));
    suppliers.trialableRuns.recent = [recent('run_1')];

    await refreshing().processDue();

    expect(runsOfSet()).toEqual([]);
    expect(memory.sets.get('set_1')?.refreshedAt).toBeNull();

    const search = await memory.searchRepository.find(SEARCH_ID);
    if (!search) {
      throw new Error('the search is missing');
    }
    await memory.searchRepository.save(search.turnOff(NOW));
    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('drops a run a person picks for good, and fills its place with the next eligible run', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_2'), recent('run_1')];
    await refreshing().processDue();
    suppliers.trialableRuns.recent = [
      recent('run_3'),
      recent('run_2'),
      recent('run_1'),
    ];

    await refreshing().drop(ReplaySetId.of('set_1'), RunId.of('run_1'));

    expect(runsOfSet()).toEqual(['run_2', 'run_3']);
    expect(
      memory.sets.get('set_1')?.dropped.map((each) => each.runId.value),
    ).toEqual(['run_1']);

    await refreshing().refreshBefore(ReplaySetId.of('set_1'));

    expect(runsOfSet()).toEqual(['run_2', 'run_3']);
  });

  it('keeps a drop when the refill after it fails, and refills at the next refresh', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_2'), recent('run_1')];
    await refreshing().processDue();
    const recentAt = suppliers.trialableRuns.recentAt.bind(
      suppliers.trialableRuns,
    );
    suppliers.trialableRuns.recentAt = async () => {
      throw new Error('Work is down');
    };

    await refreshing().drop(ReplaySetId.of('set_1'), RunId.of('run_1'));

    expect(runsOfSet()).toEqual(['run_2']);

    suppliers.trialableRuns.recentAt = recentAt;
    suppliers.trialableRuns.recent = [recent('run_3'), recent('run_1')];
    await refreshing().refreshBefore(ReplaySetId.of('set_1'));

    expect(runsOfSet()).toEqual(['run_2', 'run_3']);
  });

  it('counts a failed refresh once when two ticks try the set at the same time', async () => {
    await memory.setRepository.add(unrefreshed());
    let bothTrying!: () => void;
    const tries = new Promise<void>((resolve) => {
      bothTrying = resolve;
    });
    let trying = 0;
    suppliers.trialableRuns.recentAt = async () => {
      trying += 1;
      if (trying === 2) {
        bothTrying();
      }
      await tries;
      throw new Error('Work is down');
    };

    const transaction = oneAtATime();
    const tick = () =>
      refreshing(undefined, undefined, transaction).processDue();

    await Promise.all([tick(), tick()]);

    expect(memory.sets.get('set_1')?.failedRefreshes?.count).toBe(1);
  });

  it('lets go of a held run that went on with an answer long after newer runs took its place among the recent ones, and keeps one whose reply corrected it', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('corrected'), recent('answered')];
    await refreshing().processDue();
    suppliers.trialableRuns.recent = [];

    for (const [run, reply] of [
      ['corrected', 4],
      ['answered', 5],
    ] as const) {
      insights.sentBack.add(run);
      suppliers.trialableRuns.replayables.set(run, {
        ...unaccepted(run),
        unreplayableReason: 'asked-a-person',
        reason: 'It went on with a person’s answer.',
        sentBackOnly: true,
        replyToFirstAsk: reply,
      });
    }
    suppliers.corrections.replies.set('corrected', [4]);

    await refreshing().refreshBefore(ReplaySetId.of('set_1'));

    expect(runsOfSet()).toEqual(['corrected']);
  });

  it('keeps a run another refresh took in while this one was reading', async () => {
    await memory.setRepository.add(unrefreshed());
    const recentAt = suppliers.trialableRuns.recentAt.bind(
      suppliers.trialableRuns,
    );
    suppliers.trialableRuns.recentAt = async () => {
      suppliers.trialableRuns.recentAt = recentAt;
      suppliers.trialableRuns.recent = [recent('run_2'), recent('run_1')];
      await refreshing().refreshBefore(ReplaySetId.of('set_1'));

      return [recent('run_1')];
    };

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      true,
    );
    expect(runsOfSet()).toEqual(['run_2', 'run_1']);
  });

  it('keeps a run whose change was accepted while this refresh was reading, and another took in', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [unaccepted('run_1')];
    const acceptedChangesOf = insights.acceptedChangesOf.bind(insights);
    insights.acceptedChangesOf = async (runs) => {
      insights.acceptedChangesOf = acceptedChangesOf;
      const before = await acceptedChangesOf(runs);
      suppliers.trialableRuns.recent = [recent('run_1')];
      await refreshing().refreshBefore(ReplaySetId.of('set_1'));

      return before;
    };

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      true,
    );
    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('gives up after three readings of a set that changes each time', async () => {
    await memory.setRepository.add(unrefreshed());
    let readings = 0;
    suppliers.trialableRuns.recentAt = async () => {
      readings += 1;
      const set = memory.sets.get('set_1');

      if (set) {
        await memory.setRepository.save(set);
      }

      return [recent('run_1')];
    };

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      false,
    );
    expect(readings).toBe(3);
    expect(runsOfSet()).toEqual([]);
  });

  it('refuses to drop a run while a replay of the set is in progress', async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_1')];
    await refreshing().processDue();
    await memory.replayRepository.add(aReplay({ count: 1 }));

    await expect(
      refreshing().drop(ReplaySetId.of('set_1'), RunId.of('run_1')),
    ).rejects.toThrow(ReplaySetInUseError);
    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('does not refresh before a search while a replay of the set is in progress', async () => {
    await memory.setRepository.add(unrefreshed());
    await memory.replayRepository.add(aReplay({ count: 1 }));
    suppliers.trialableRuns.recent = [recent('run_1')];

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      false,
    );
    expect(runsOfSet()).toEqual([]);
  });

  it('does not refresh a set while a check of it waits for its baseline', async () => {
    await memory.setRepository.add(unrefreshed());
    await checks.add(aCheck());
    suppliers.trialableRuns.recent = [recent('run_1')];

    await refreshing().processDue();

    expect(runsOfSet()).toEqual([]);
  });

  it('refreshes the sets that waited longest first, so none starves', async () => {
    for (const [id, days] of [
      ['set_c', 3],
      ['set_a', null],
      ['set_b', 5],
    ] as const) {
      await memory.setRepository.add(
        ReplaySet.rehydrate({
          ...stateOf(unrefreshed()),
          id: ReplaySetId.of(id),
          station: { ...STATION, stationId: StationId.of(`station_${id}`) },
          refreshedAt:
            days === null ? null : new Date(NOW.getTime() - days * DAY_MS),
        }),
      );
    }

    const due = await memory.setRepository.dueForRefresh(refreshCutoff(NOW));

    expect(due.map((each) => each.id.value)).toEqual([
      'set_a',
      'set_b',
      'set_c',
    ]);
  });

  it('refreshes a free set even when more sets than one tick takes are in use', async () => {
    const busy = aSet(1);

    for (let at = 0; at < 20; at += 1) {
      const set = ReplaySet.rehydrate({
        ...stateOf(busy),
        id: ReplaySetId.of(`set_0_${String(at).padStart(2, '0')}`),
        refreshedAt: null,
      });

      await memory.setRepository.add(set);
      await memory.replayRepository.add(
        replayFor(set, `replay_busy_${at}`, 'candidate_busy', null)
          .reserving(slots(1), () => RunId.of(`busy_run_${at}`), new Date())
          .stop(NOW, BY, 'search-ended'),
      );
    }
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_1')];

    await refreshing().processDue();

    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('does not refresh a set while a stopped replay of it still holds a runner', async () => {
    await memory.setRepository.add(unrefreshed());
    await memory.replayRepository.add(
      aReplay({ count: 1 })
        .reserving(slots(1), () => RunId.of('replay_run_1'), new Date())
        .stop(NOW, BY, 'search-ended'),
    );
    suppliers.trialableRuns.recent = [recent('run_1')];

    await refreshing().processDue();

    expect(runsOfSet()).toEqual([]);
  });

  it('refreshes before a search, whenever it was last refreshed', async () => {
    await memory.setRepository.add(unrefreshed(NOW));
    suppliers.trialableRuns.recent = [recent('run_1')];

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      true,
    );
    expect(runsOfSet()).toEqual(['run_1']);
  });

  it('re-pins, before a search, entries pinned with a reference that gives the judge nothing, and lets go of those that still resolve to nothing (agents that edit through Bash leave no Edit hunks)', async () => {
    const pulled = new FakePulledChanges();
    const judged = new FakeJudgedRuns();
    const pinnedEmpty = (run: string) =>
      ReplaySetEntry.of({
        runId: RunId.of(run),
        taskId: TaskId.of(`task_of_${run}`),
        endedAt: NOW,
        addedAt: NOW,
        reference: AcceptedReference.of({
          run: RunId.of(`accepted_${run}`),
          stacks: [],
        }),
      });
    await memory.setRepository.add(
      ReplaySet.rehydrate({
        ...stateOf(unrefreshed(NOW)),
        entries: [pinnedEmpty('stacked'), pinnedEmpty('stackless')],
      }),
    );
    for (const run of ['stacked', 'stackless']) {
      insights.acceptedLater.set(run, `accepted_${run}`);
      judged.unchanged.add(`accepted_${run}`);
    }
    pulled.pushed.set('accepted_stacked', ['cs_own']);

    expect(
      await refreshing(pulled, judged).refreshBefore(ReplaySetId.of('set_1')),
    ).toBe(true);

    const set = memory.sets.get('set_1');

    expect(runsOfSet()).toEqual(['stacked']);
    expect(set?.entries[0]?.reference.stacks).toEqual(['cs_own']);
    expect(set?.lastRefresh?.removed.map((each) => each.value)).toEqual([
      'stacked',
      'stackless',
    ]);
  });

  it('re-pins, before a search, an entry pinned with no stacks once its accepted run has stacks, though its own hunks still resolve the empty pin', async () => {
    const pulled = new FakePulledChanges();
    await memory.setRepository.add(
      ReplaySet.rehydrate({
        ...stateOf(unrefreshed(NOW)),
        entries: [
          ReplaySetEntry.of({
            runId: RunId.of('run_1'),
            taskId: TaskId.of('task_of_run_1'),
            endedAt: NOW,
            addedAt: NOW,
            reference: AcceptedReference.of({
              run: RunId.of('accepted_run_1'),
              stacks: [],
            }),
          }),
        ],
      }),
    );
    insights.acceptedLater.set('run_1', 'accepted_run_1');
    pulled.pushed.set('accepted_run_1', ['cs_own']);

    await refreshing(pulled).refreshBefore(ReplaySetId.of('set_1'));

    expect(runsOfSet()).toEqual(['run_1']);
    expect(memory.sets.get('set_1')?.entries[0]?.reference.stacks).toEqual([
      'cs_own',
    ]);
  });

  it('refreshes no set whose station is gone', async () => {
    await memory.setRepository.add(unrefreshed().stationLeft(NOW));
    suppliers.trialableRuns.recent = [recent('run_1')];

    await refreshing().processDue();

    expect(await refreshing().refreshBefore(ReplaySetId.of('set_1'))).toBe(
      false,
    );
    expect(runsOfSet()).toEqual([]);
  });
});

describe('DropReplaySetEntryHandler', () => {
  const dropping = (mayPlan: boolean, station = STATION.stationId.value) =>
    new DropReplaySetEntryHandler(
      accessFor(memory, suppliers, mayPlan),
      refreshing(),
      new ReplaySetViews(suppliers.trialableRuns),
    ).execute(
      new DropReplaySetEntryCommand(
        STATION.teamId.value,
        station,
        'run_1',
        ACTOR,
      ),
    );

  beforeEach(async () => {
    await memory.setRepository.add(unrefreshed());
    suppliers.trialableRuns.recent = [recent('run_1')];
    await refreshing().processDue();
  });

  it('drops the run for a person who may plan, and answers with the set and the runs dropped from it', async () => {
    suppliers.trialableRuns.recent = [recent('run_2'), recent('run_1')];

    expect(await dropping(true)).toMatchObject({
      outcome: 'dropped',
      set: {
        entries: [expect.objectContaining({ runId: 'run_2' })],
        dropped: [expect.objectContaining({ runId: 'run_1' })],
      },
    });
  });

  it('refuses a person who may only read before it looks for the station, and drops nothing', async () => {
    expect(await dropping(false)).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
    expect(await dropping(false, 'station_unknown')).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
    expect(runsOfSet()).toEqual(['run_1']);
    expect(memory.sets.get('set_1')?.dropped).toEqual([]);
  });
});
