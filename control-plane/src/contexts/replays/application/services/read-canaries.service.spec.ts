import type {
  CanaryPatternRequest,
  CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import type {
  CanaryRunRef,
  CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import type {
  CanarySettings,
  CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import type {
  RunSettlement,
  RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import {
  Canary,
  type CanaryPlan,
} from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { CanaryVersionConflictError } from '@replays/domain/exceptions/canary-version-conflict.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-16T12:00:00Z');

const refs: readonly CanaryRunRef[] = [
  { runId: 'live_1', taskId: 'task_1', arm: 'live' },
  { runId: 'live_2', taskId: 'task_2', arm: 'live' },
  { runId: 'live_unsettled', taskId: 'task_3', arm: 'live' },
  { runId: 'variant_1', taskId: 'task_4', arm: 'variant' },
  { runId: 'variant_2', taskId: 'task_5', arm: 'variant' },
];

const settlement = (settled: boolean): RunSettlement => ({
  settled,
  sentBackOrHeld: false,
  checkFailed: false,
  cost: { amount: 1, currency: 'USD' },
});

const readPatternsOf = async (): Promise<CanaryPatternRequest | undefined> => {
  let asked: CanaryPatternRequest | undefined;
  const fingerprint = StationFingerprint.of('c'.repeat(64));
  const canary: Canary = partial<Canary>({
    id: CanaryId.of('canary_1'),
    searchId: SearchId.of('search_1'),
    pullRequestId: ConfigPullRequestId.of('pr_1'),
    basedOn: fingerprint,
    station: {
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
    },
    plan: partial<CanaryPlan>({
      aim: 'pattern',
      margin: 0.05,
      harmMargin: 0.1,
      alpha: 0.05,
      ceiling: 100,
      currency: 'USD',
      endsAt: new Date(NOW.getTime() + 60_000),
    }),
    isRunning: true,
    windowEndedBy: () => false,
    read: (): Canary => canary,
  });
  const patterns: CanaryPatternsPort = {
    read: async (request) => {
      asked = request;
      return null;
    },
  };

  await new ReadCanaries(
    partial<CanaryRepository>({ save: async () => undefined }),
    partial<ConfigPullRequestRepository>({
      find: async () => partial<ConfigPullRequest>({ current: 'opened' }),
    }),
    partial<CanaryStationsPort>({
      settingsOf: async () => partial<CanarySettings>({ enabled: true }),
    }),
    partial<StationConfigs>({
      live: async () => partial<LiveConfig>({ fingerprint }),
    }),
    partial<CanaryRunsPort>({ of: async () => refs }),
    partial<RunSettlementsPort>({
      of: async () =>
        new Map(
          refs.map((each) => [
            each.runId,
            settlement(each.runId !== 'live_unsettled'),
          ]),
        ),
    }),
    partial<SearchRepository>({
      find: async () =>
        partial<Search>({
          asks: [partial<SearchAsk>({ name: CandidateName.rehydrate('p') })],
        }),
    }),
    patterns,
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ warn: () => undefined }),
  ).read(canary);

  return asked;
};

describe('ReadCanaries', () => {
  it('holds each variant run to the live arm’s settled runs, and a live run to none (R11-P2-71)', async () => {
    const asked = await readPatternsOf();

    expect(asked?.runs).toEqual([
      { runId: 'live_1', taskId: 'task_1' },
      { runId: 'live_2', taskId: 'task_2' },
      { runId: 'live_unsettled', taskId: 'task_3' },
      { runId: 'variant_1', taskId: 'task_4', against: ['live_1', 'live_2'] },
      { runId: 'variant_2', taskId: 'task_5', against: ['live_1', 'live_2'] },
    ]);
  });
});

describe('ReadCanaries on a line change', () => {
  const BASED_ON = StationFingerprint.of('c'.repeat(64));

  const canaryOn = (id: string, lineId: string, stationId: string) => {
    const stops: string[] = [];
    const canary: Canary = partial<Canary>({
      id: CanaryId.of(id),
      pullRequestId: ConfigPullRequestId.of(`pr_${id}`),
      basedOn: BASED_ON,
      isRunning: true,
      station: {
        lineId: LineId.of(lineId),
        stationId: StationId.of(stationId),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
      },
      stop: (because): Canary => {
        stops.push(because);
        return partial<Canary>({ id: CanaryId.of(id) });
      },
    });

    return { canary, stops };
  };

  const changedAt = async (
    running: readonly Canary[],
    liveOf: (stationId: StationId) => StationFingerprint,
  ) => {
    const saved: string[] = [];

    await new ReadCanaries(
      partial<CanaryRepository>({
        running: async () => running,
        save: async (canary) => {
          saved.push(canary.id.value);
        },
      }),
      partial<ConfigPullRequestRepository>({
        find: async () => partial<ConfigPullRequest>({ current: 'opened' }),
      }),
      partial<CanaryStationsPort>({
        settingsOf: async () => partial<CanarySettings>({ enabled: true }),
      }),
      partial<StationConfigs>({
        live: async (_lineId, stationId) =>
          partial<LiveConfig>({ fingerprint: liveOf(stationId) }),
      }),
      partial<CanaryRunsPort>({}),
      partial<RunSettlementsPort>({}),
      partial<SearchRepository>({}),
      partial<CanaryPatternsPort>({}),
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: () => undefined }),
    ).lineChanged(LineId.of('line_1'));

    return saved;
  };

  it('stops at once a canary whose station’s live config moved on while its pull request stayed open, and leaves the others running (R11-P2-95)', async () => {
    const moved = canaryOn('moved', 'line_1', 'station_moved');
    const kept = canaryOn('kept', 'line_1', 'station_kept');
    const elsewhere = canaryOn('elsewhere', 'line_2', 'station_moved');
    const saved = await changedAt(
      [moved.canary, kept.canary, elsewhere.canary],
      (stationId) =>
        stationId.value === 'station_moved'
          ? StationFingerprint.of('d'.repeat(64))
          : BASED_ON,
    );

    expect(moved.stops).toEqual(['live-changed']);
    expect([...kept.stops, ...elsewhere.stops]).toEqual([]);
    expect(saved).toEqual(['moved']);
  });
});

describe('ReadCanaries when a canary changes between its load and its save', () => {
  const OLD_LIVE = StationFingerprint.of('c'.repeat(64));
  const NEW_LIVE = StationFingerprint.of('d'.repeat(64));
  const STARTED = new Date('2026-12-10T12:00:00Z');
  const ENDS = new Date('2026-12-24T12:00:00Z');

  const canaryOf = (
    id: string,
    over: { basedOn?: StationFingerprint; stationId?: string } = {},
  ): Canary =>
    Canary.start({
      id: CanaryId.of(id),
      station: {
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        stationId: StationId.of(over.stationId ?? `station_${id}`),
      },
      pullRequestId: ConfigPullRequestId.of(`pr_${id}`),
      searchId: SearchId.of('search_1'),
      candidateId: CandidateId.of('candidate_1'),
      basedOn: over.basedOn ?? OLD_LIVE,
      proposing: StationFingerprint.of('e'.repeat(64)),
      commit: 'commit_1',
      plan: {
        aim: 'no-worse',
        share: 0.3,
        margin: 0.05,
        harmMargin: 0.05,
        alpha: 0.05,
        decidableBy: ENDS,
        endsAt: ENDS,
        onPass: 'merge',
        ceiling: 10,
        currency: 'USD',
      },
      approval: { by: 'review', login: 'octocat' },
      at: STARTED,
    });

  const passed = (canary: Canary): Canary =>
    canary.read(
      {
        live: { runs: 40, settled: 30, costed: 30, spent: 30 },
        variant: { runs: 30, settled: 25, costed: 25, spent: 25 },
        extraCost: 0,
        extraCostAtLeast: 0,
        guards: [],
        patternFrom: null,
        decision: { kind: 'pass', confidence: 'high' },
      },
      NOW,
    );

  // Saves by version, as the database does.
  const storeOf = (...canaries: readonly Canary[]) => {
    const rows = new Map(canaries.map((each) => [each.id.value, each]));
    const at = (id: string): Canary => {
      const row = rows.get(id);

      if (!row) {
        throw new Error(`no canary ${id}`);
      }
      return row;
    };
    const store = {
      running: async () => [...rows.values()].filter((each) => each.isRunning),
      find: async (id: CanaryId) => rows.get(id.value) ?? null,
      save: async (saved: Canary) => {
        if (rows.get(saved.id.value)?.version !== saved.version) {
          throw new CanaryVersionConflictError(saved.id.value);
        }

        rows.set(
          saved.id.value,
          Canary.rehydrate({
            id: saved.id,
            station: saved.station,
            pullRequestId: saved.pullRequestId,
            searchId: saved.searchId,
            candidateId: saved.candidateId,
            basedOn: saved.basedOn,
            proposing: saved.proposing,
            commit: saved.commit,
            plan: saved.plan,
            approval: saved.approval,
            startedAt: saved.startedAt,
            state: saved.current,
            end: saved.end,
            reading: saved.reading,
            readAt: saved.readAt,
            version: saved.version + 1,
          }),
        );
      },
    };

    return {
      ...store,
      at,
      add: (canary: Canary) => rows.set(canary.id.value, canary),
      remove: (id: string) => rows.delete(id),
      // Another writer saves the canary as it is, so its version moves on.
      touch: (id: string) => store.save(at(id)),
      endings: () =>
        Object.fromEntries(
          [...rows.values()].map((each) => [
            each.id.value,
            each.end?.because ?? each.current,
          ]),
        ),
    };
  };

  const readerOf = (
    store: ReturnType<typeof storeOf>,
    over: {
      live?: (stationId: StationId) => Promise<StationFingerprint>;
      runs?: () => Promise<readonly CanaryRunRef[]>;
      settled?: (runId: string) => RunSettlement;
      save?: (canary: Canary) => Promise<void>;
    } = {},
  ) => {
    const warned: unknown[] = [];
    const reader = new ReadCanaries(
      partial<CanaryRepository>({
        running: store.running,
        find: store.find,
        save: over.save ?? store.save,
      }),
      partial<ConfigPullRequestRepository>({
        find: async () => partial<ConfigPullRequest>({ current: 'opened' }),
      }),
      partial<CanaryStationsPort>({
        settingsOf: async () => partial<CanarySettings>({ enabled: true }),
      }),
      partial<StationConfigs>({
        live: async (_lineId, stationId) =>
          partial<LiveConfig>({
            fingerprint: (await over.live?.(stationId)) ?? NEW_LIVE,
          }),
      }),
      partial<CanaryRunsPort>({ of: over.runs ?? (async () => []) }),
      partial<RunSettlementsPort>({
        of: async (runIds) =>
          new Map(
            runIds.map((runId) => [
              runId,
              over.settled?.(runId) ?? settlement(true),
            ]),
          ),
      }),
      partial<SearchRepository>({ find: async () => null }),
      partial<CanaryPatternsPort>({ read: async () => null }),
      partial<ClockPort>({ now: () => NOW, sleep: async () => undefined }),
      partial<LoggerPort>({
        warn: (fields) => {
          warned.push(fields);
        },
      }),
    );

    return { reader, warned };
  };

  // Something else happens once, after the reader loaded the canary and before it saves it.
  const once = (happen: () => unknown) => {
    let happened = false;

    return async () => {
      if (!happened) {
        happened = true;
        await happen();
      }
    };
  };

  const LINE = LineId.of('line_1');

  it('still stops at once a canary that a timed read saved in between (R11-P2-95)', async () => {
    const store = storeOf(canaryOf('one'));
    const timedRead = once(() => store.touch('one'));
    const { reader, warned } = readerOf(store, {
      live: async () => {
        await timedRead();
        return NEW_LIVE;
      },
    });

    await reader.lineChanged(LINE);

    expect(store.endings()).toEqual({ one: 'live-changed' });
    expect(warned).toEqual([]);
  });

  it('leaves a canary that ended by itself in between, and the one started anew on the new live config', async () => {
    const store = storeOf(canaryOf('one', { stationId: 'station_1' }));
    const endedAndStartedAnew = once(async () => {
      await store.save(passed(store.at('one')));
      store.add(
        canaryOf('anew', { stationId: 'station_1', basedOn: NEW_LIVE }),
      );
    });
    const { reader, warned } = readerOf(store, {
      live: async () => {
        await endedAndStartedAnew();
        return NEW_LIVE;
      },
    });

    await reader.lineChanged(LINE);

    expect(store.endings()).toEqual({ one: 'no-worse', anew: 'running' });
    expect(warned).toEqual([]);
  });

  it('decides again from the live config as it is now: one changed back stops nothing', async () => {
    const store = storeOf(canaryOf('one'));
    let live = NEW_LIVE;
    const { reader } = readerOf(store, {
      live: async () => {
        const seen = live;

        if (seen === NEW_LIVE) {
          await store.touch('one');
          live = OLD_LIVE;
        }
        return seen;
      },
    });

    await reader.lineChanged(LINE);

    expect(store.endings()).toEqual({ one: 'running' });
  });

  it('leaves alone a canary deleted in between', async () => {
    const store = storeOf(canaryOf('one'));
    const deleted = once(() => store.remove('one'));
    const { reader, warned } = readerOf(store, {
      live: async () => {
        await deleted();
        return NEW_LIVE;
      },
    });

    await reader.lineChanged(LINE);

    expect(store.endings()).toEqual({});
    expect(warned).toEqual([]);
  });

  it('stops the other canaries of the line when one cannot be saved, and logs why', async () => {
    const store = storeOf(canaryOf('one'), canaryOf('two'), canaryOf('three'));
    const down = new Error('the database is down');
    const { reader, warned } = readerOf(store, {
      save: async (canary) => {
        if (canary.id.value === 'one') {
          throw down;
        }
        if (canary.id.value === 'two') {
          await store.touch('two');
        }
        await store.save(canary);
      },
    });

    await reader.lineChanged(LINE);

    expect(store.endings()).toEqual({
      one: 'running',
      two: 'running',
      three: 'live-changed',
    });
    // One that changed at every try is still running on the old live config, so that is said too.
    expect(warned).toEqual([
      { err: down, canaryId: 'one' },
      { err: new CanaryVersionConflictError('two'), canaryId: 'two' },
    ]);
  });

  it('does not write a canary back to running when a timed read meets its stop', async () => {
    const store = storeOf(canaryOf('one'));
    let live = OLD_LIVE;
    const stopping = readerOf(store, { live: async () => live });
    const stoppedMeanwhile = once(async () => {
      live = NEW_LIVE;
      await stopping.reader.lineChanged(LINE);
    });
    const { reader, warned } = readerOf(store, {
      live: async () => live,
      runs: async () => {
        await stoppedMeanwhile();
        return [];
      },
    });

    await reader.processDue();

    expect(store.endings()).toEqual({ one: 'live-changed' });
    expect(store.at('one').readAt).toBeNull();
    expect(warned).toEqual([]);
  });

  // Runs enough for the comparison to decide.
  const many: readonly CanaryRunRef[] = Array.from(
    { length: 3_000 },
    (_, at) => ({
      runId: `${at % 10 < 3 ? 'variant' : 'live'}_${at}`,
      taskId: `task_${at}`,
      arm: at % 10 < 3 ? 'variant' : 'live',
    }),
  );

  it.each([
    { verdict: 'pass', ending: 'no-worse', sentBack: false },
    { verdict: 'fail', ending: 'worse', sentBack: true },
  ])(
    'does not $verdict on a live config that changed while its runs were read, and stops instead (R11-P2-95)',
    async ({ ending, sentBack }) => {
      const endedOn = async (changed: StationFingerprint) => {
        const store = storeOf(canaryOf('one'));
        let live = OLD_LIVE;
        const { reader, warned } = readerOf(store, {
          live: async () => live,
          runs: async () => {
            live = changed;
            return many;
          },
          settled: (runId) => ({
            ...settlement(true),
            sentBackOrHeld: sentBack && runId.startsWith('variant'),
          }),
        });

        await reader.processDue();
        expect(warned).toEqual([]);

        return store.endings();
      };

      expect(await endedOn(OLD_LIVE)).toEqual({ one: ending });
      expect(await endedOn(NEW_LIVE)).toEqual({ one: 'live-changed' });
    },
  );

  it('compares no runs of a canary its timed read stops', async () => {
    const store = storeOf(canaryOf('one'));
    let compared = 0;
    const { reader, warned } = readerOf(store, {
      runs: async () => {
        compared++;
        return [];
      },
    });

    const read = await reader.read(store.at('one'));

    expect(read.end?.because).toBe('live-changed');
    expect(store.endings()).toEqual({ one: 'live-changed' });
    expect(compared).toBe(0);
    expect(warned).toEqual([]);
  });

  it('reads the canary as it is stored now when a timed read no longer has a reason to stop it', async () => {
    const store = storeOf(canaryOf('one'));
    let live = NEW_LIVE;
    const { reader } = readerOf(store, {
      live: async () => {
        const seen = live;

        if (seen === NEW_LIVE) {
          await store.touch('one');
          live = OLD_LIVE;
        }
        return seen;
      },
    });

    await reader.processDue();

    expect(store.endings()).toEqual({ one: 'running' });
    expect(store.at('one').readAt).toEqual(NOW);
  });

  it('reads the other canaries when one cannot be saved, and logs why', async () => {
    const store = storeOf(canaryOf('one'), canaryOf('two'));
    const down = new Error('the database is down');
    const { reader, warned } = readerOf(store, {
      live: async () => OLD_LIVE,
      save: async (canary) => {
        if (canary.id.value === 'one') {
          throw down;
        }
        await store.save(canary);
      },
    });

    await reader.processDue();

    expect(store.at('one').readAt).toBeNull();
    expect(store.at('two').readAt).toEqual(NOW);
    expect(warned).toEqual([{ err: down, canaryId: 'one' }]);
  });
});
