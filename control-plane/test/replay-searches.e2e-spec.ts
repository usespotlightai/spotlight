import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { QUIET } from '@replays/application/services/replays.fake-spec';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import {
  REPLAY_SET_SIZE,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayCheckVersionConflictError } from '@replays/domain/exceptions/replay-check-version-conflict.error';
import { SearchInProgressError } from '@replays/domain/exceptions/search-in-progress.error';
import { SearchVersionConflictError } from '@replays/domain/exceptions/search-version-conflict.error';
import { StationHasReplaySetError } from '@replays/domain/exceptions/station-has-replay-set.error';
import {
  finishedUndecided,
  gatingAgain,
} from '@replays/domain/reopened-gates.fake-spec';
import {
  AT,
  aBudget,
  aCheck,
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  endOf,
  FINGERPRINT,
  HASHES,
  LIVE_FINGERPRINT,
  later,
  measuresOf,
  NOW,
  replayedAs,
  replayFor,
  SEARCH_ID,
  STATION,
  searchRunIds,
  slots,
  UNSCORED,
} from '@replays/domain/replays.fake-spec';
import { type RefreshCutoff } from '@replays/domain/services/replay-set-refresh';
import { scoresOf } from '@replays/domain/services/search-scores';
import { referenced } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleCandidateRepository } from '@replays/infrastructure/persistence/drizzle/repositories/candidate.repository';
import { DrizzleReplayCheckRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-check.repository';
import { DrizzleReplaySetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-set.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let context: DrizzleContext;
let searches: DrizzleSearchRepository;
let sets: DrizzleReplaySetRepository;
let candidates: DrizzleCandidateRepository;
let replays: DrizzleReplayRepository;
let checks: DrizzleReplayCheckRepository;
const dispatched: DomainEvent[] = [];

beforeAll(async () => {
  database = await openDatabase('replay_searches');
  context = new DrizzleContext(database.db);
  const dispatcher = {
    dispatch: async (events: readonly DomainEvent[]) => {
      dispatched.push(...events);
    },
  };

  searches = new DrizzleSearchRepository(
    context,
    dispatcher,
    new DrizzleSearchJudgeSpends(context),
  );
  sets = new DrizzleReplaySetRepository(context, dispatcher);
  candidates = new DrizzleCandidateRepository(context, dispatcher);
  replays = new DrizzleReplayRepository(
    context,
    dispatcher,
    new DrizzleReplayOutcomes(context),
    QUIET,
  );
  checks = new DrizzleReplayCheckRepository(context, dispatcher);
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  dispatched.length = 0;
  await database.db.execute(
    'truncate replay_search, replay_set, replay_candidate, replay, replay_check cascade',
  );
});

const SEED = ReplayId.of('replay_seed');

const DAY_MS = 24 * 60 * 60 * 1_000;

const usd = (amount: number) => Money.of(amount, 'USD');

const charged = (amount: number) => ({ spent: usd(amount), unpriced: 0 });

const searchAt = (id: string): Search =>
  aSearch({ id, set: aSet(10, `set_of_${id}`) });

const travelled = (search: Search): Search => {
  const runs = searchRunIds();

  return search
    .recordReplayEndState(SEED, 'finished', charged(5), NOW, runs, true)
    .queueRun(RunId.of('search_run_1'))
    .acceptProposal(
      RunId.of('search_run_1'),
      {
        candidateId: CandidateId.of('candidate_terse'),
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    )
    .proposalRejected(RunId.of('search_run_1'))
    .recordAgentSpend(
      RunId.of('search_run_1'),
      ModelSpent.of([usd(0.75)], 0),
      later(1),
      runs,
    )
    .recordRunEnd(
      RunId.of('search_run_1'),
      { failed: false, started: true },
      later(1),
      runs,
    )
    .recordReplayEndState(
      ReplayId.of('replay_terse'),
      'finished',
      charged(2.5),
      later(2),
      runs,
      true,
    );
};

const cutoffAt = (before: Date): RefreshCutoff => ({
  at: NOW,
  before,
  unfilledBefore: before,
  size: REPLAY_SET_SIZE,
});

describe('DrizzleSearchRepository', () => {
  it('stores a search as it was started, and as it travelled', async () => {
    const started = aSearch();

    await searches.add(started);

    expect(dispatched.map((each) => each.kind)).toEqual([]);

    const found = await searches.find(SEARCH_ID);

    expect(found?.current).toBe('seeding');
    expect(found?.split.equals(started.split)).toBe(true);
    expect(found?.budget.equals(started.budget)).toBe(true);
    expect(found?.agent).toEqual(started.agent);
    expect(found?.seed.fingerprint.equals(started.seed.fingerprint)).toBe(true);

    const moved = travelled(present(found));

    await searches.save(moved);

    const again = present(await searches.find(SEARCH_ID));

    expect(again.version).toBe(1);
    expect(again.current).toBe('searching');
    expect(again.seed.replay.equals(moved.seed.replay)).toBe(true);
    expect(again.iterations.map((each) => each.current)).toEqual([
      'ended',
      'wanted',
    ]);
    expect(again.iterations[0]?.attempts).toBe(2);
    expect(
      again.iterations[0]?.proposals[0]?.equals(
        present(firstOf(present(firstOf(moved.iterations)).proposals)),
      ),
    ).toBe(true);
    expect(
      again.iterations[0]?.agentSpent?.equals(
        present(moved.iterations[0]?.agentSpent),
      ),
    ).toBe(true);
    expect(again.spent.amount).toBe(8.25);
    expect((await searches.ranAs(RunId.of('search_run_2')))?.id).toEqual(
      SEARCH_ID,
    );
    expect(await searches.ranAs(RunId.of('elsewhere'))).toBeNull();
    expect(dispatched.map((each) => each.kind)).toContain(
      'search.iteration-requested',
    );
  });

  it('stores what it held out and how it ended, and reads the picks its station may make again', async () => {
    const runs = searchRunIds();
    let search = travelled(aSearch({ budget: aBudget({ iterations: 2 }) }));

    search = search.recordRunEnd(
      RunId.of('search_run_2'),
      { failed: true, started: false },
      later(3),
      runs,
    );
    search = search.heldOutFrom(
      scoresOf(
        search,
        [
          replayedAs(
            replayFor(aSet(10), 'replay_seed', 'candidate_live', null, true),
            () => 'completed',
            3,
          ).outcome(),
          replayedAs(
            replayFor(
              aSet(10),
              'replay_terse',
              'candidate_terse',
              search.split.searchedRuns,
            ),
            () => 'completed',
          ).outcome(),
        ],
        0.05,
      ),
      () => ReplayId.of('held_out_terse'),
      later(4),
    );
    search = search.recordReplayEndState(
      ReplayId.of('held_out_terse'),
      'ceiling-reached',
      charged(1),
      later(5),
      runs,
      true,
    );

    await searches.add(search);

    const found = present(await searches.find(SEARCH_ID));

    expect(found.current).toBe('finished');
    expect(found.stopReason).toBe('iterations-spent');
    expect(found.endedAt).toEqual(later(5));
    expect(found.heldOut).toHaveLength(1);
    expect(found.heldOut[0]?.replay.end).toBe('ceiling-reached');
    expect(found.heldOut[0]?.replay.spent?.amount).toBe(1);
    expect(await searches.activeAtStation(STATION.stationId)).toBeNull();

    // R11-P1-105: a pick that waits for another config pull request is read with when it was made, without iterations; one superseded since is not read again.
    await searches.save(
      found.picked(
        { outcome: 'declined', reason: 'pull-request-open' },
        later(6),
      ),
    );

    const waits = {
      outcome: 'declined',
      reason: 'pull-request-open',
      decidedAt: later(6),
    };

    expect(
      (await searches.repickCandidatesAt(STATION.stationId)).map(
        (each) => each.pick,
      ),
    ).toEqual([waits]);
    expect(await searches.repickCandidates()).toHaveLength(1);
    expect(await searches.picksAtStation(STATION.stationId)).toEqual([
      {
        searchId: SEARCH_ID,
        stationId: STATION.stationId,
        pattern: null,
        objective: 'success',
        state: 'finished',
        pick: waits,
        startedAt: NOW,
        endedAt: later(5),
      },
    ]);

    await searches.save(
      present(await searches.find(SEARCH_ID)).superseded(later(7)),
    );

    expect(await searches.repickCandidatesAt(STATION.stationId)).toEqual([]);
  });

  it('stores what the seed measured, what each candidate was funded with, and an inconclusive pick', async () => {
    const runIds = searchRunIds();
    const run = RunId.of('search_run_1');
    let search = aSearch({
      set: aSet(30),
      calibrates: true,
      budget: aBudget({ ceiling: 10 }),
      keep: ['model'],
    })
      .recordReplayEndState(
        SEED,
        'ceiling-reached',
        { spent: usd(5.43), unpriced: 0, measured: 37 },
        NOW,
        runIds,
        true,
      )
      .queueRun(run)
      .acceptProposal(
        run,
        {
          candidateId: CandidateId.of('candidate_runbook'),
          name: CandidateName.searched('runbook-sync'),
          replayId: ReplayId.of('replay_runbook'),
        },
        null,
      );
    const funded = present(search.proposals[0]?.replay.ceiling);

    await searches.add(search);

    const found = present(await searches.find(SEARCH_ID));

    expect(found.seed.replay.measured).toBe(37);
    expect(found.keep).toEqual(['model']);
    expect(found.perRunCost.equals(search.perRunCost)).toBe(true);
    expect(found.proposals[0]?.replay.ceiling?.equals(funded)).toBe(true);

    search = found
      .recordAgentSpend(run, ModelSpent.of([usd(0.11)], 0), later(1), runIds)
      .recordRunEnd(run, { failed: false, started: true }, later(1), runIds)
      .recordReplayEndState(
        ReplayId.of('replay_runbook'),
        'ceiling-reached',
        { spent: funded, unpriced: 0, measured: 4 },
        later(2),
        runIds,
        false,
      );

    expect(search.current).toBe('finished');

    await searches.save(
      search.picked({
        outcome: 'declined',
        reason: 'inconclusive',
        compared: 4,
      }),
    );

    expect((await searches.find(SEARCH_ID))?.pick).toEqual({
      outcome: 'declined',
      reason: 'inconclusive',
      compared: 4,
    });
  });

  it('stores a seed sized to its calibration, and the raised ceiling its replay runs under (R11-P3-15)', async () => {
    const search = aSearch({
      set: aSet(28),
      calibrates: true,
      budget: aBudget({ ceiling: 29, iterations: 1 }),
    });
    const sized = search.seedSizedFor(
      { p90: usd(0.6), runs: 6 },
      13,
    ).seedCeiling;
    const seed = Replay.start({
      judge: A_TEAM_JUDGE,
      id: SEED,
      set: aSet(28).snapshot,
      candidate: candidateOf('live').asReplayed,
      baseline: true,
      ceiling: search.ceilingSplit.seedReplay,
      at: NOW,
      by: BY,
      searchId: SEARCH_ID,
      calibration: true,
      repeats: 3,
    });

    await searches.add(search);
    await replays.add(seed);
    await searches.save(
      present(await searches.find(SEARCH_ID)).seedSizedFor(
        { p90: usd(0.6), runs: 6 },
        13,
      ),
    );
    await replays.save(present(await replays.find(SEED)).raisedTo(sized));

    expect(
      (await searches.find(SEARCH_ID))?.plannedReplay(SEED, null)?.ceiling,
    ).toEqual(sized);
    expect((await replays.find(SEED))?.ceiling).toEqual(sized);
  });

  it('loads a calibration whose first checks were stored as running beside a recheck, those runs as not scored, and logs the replay once', async () => {
    const passes = JudgeVerdict.of({
      claimResults: [true],
      claims: ['It drains the queue.'],
      passThreshold: 1,
      model: 'judge/model',
      reference: true,
      reasons: [],
      guidance: null,
    });
    const unjudged = concludedAll(
      aReplay({
        count: 1,
        repeats: 2,
        calibration: true,
        candidate: candidateOf('live'),
      }),
      { judged: false },
    );
    const calibrated = unjudged.entries.reduce(
      (built, each) =>
        built.recordVerdict(present(each.run), passes, later(64_000)),
      unjudged,
    );

    await replays.add(calibrated);
    await database.db.execute(
      sql`update replay_entry set checks = '{"state":"checking","failedAt":[],"why":null}', recheck = '{"state":"checking","failedAt":[],"why":null}', succeeded = null where replay_id = ${calibrated.id.value} and position in (0, 1)`,
    );

    const warned: object[] = [];
    const context = new DrizzleContext(database.db);
    const found = present(
      await new DrizzleReplayRepository(
        context,
        { dispatch: async () => {} },
        new DrizzleReplayOutcomes(context),
        {
          ...QUIET,
          warn: (fields: object) => {
            warned.push(fields);
          },
        },
      ).find(calibrated.id),
    );
    const lost = found
      .outcome()
      .entries.filter((each) => each.checks?.state === 'unchecked');

    expect(found.current).toBe('finished');
    expect(lost).toHaveLength(2);
    expect(warned).toEqual([{ replayId: calibrated.id.value, runs: 2 }]);
    expect(lost[0]).toMatchObject({
      concluded: true,
      succeeded: null,
      recheck: null,
    });
    expect(lost[0]?.reasons[0]).toMatchObject({
      code: 'check-skipped',
      detail: 'result-lost',
    });
  });

  it('stores the price a calibration’s plan showed, and its stop for costing more (R11-P3-16)', async () => {
    const calibration = Replay.start({
      judge: A_TEAM_JUDGE,
      id: SEED,
      set: aSet(28).snapshot,
      candidate: candidateOf('live').asReplayed,
      baseline: false,
      ceiling: Money.ceiling(11, 'USD'),
      plannedRate: usd(0.076),
      at: NOW,
      by: BY,
      calibration: true,
      repeats: 2,
    });

    await replays.add(calibration);

    expect((await replays.find(SEED))?.plannedRate).toEqual(usd(0.076));

    await replays.save(
      present(await replays.find(SEED)).stop(NOW, BY, 'mispriced'),
    );

    expect((await replays.find(SEED))?.stoppedBecause).toBe('mispriced');
  });

  it('allows one active search per station, and another once the first ended', async () => {
    const first = aSearch();

    await searches.add(first);

    expect((await searches.activeAtStation(STATION.stationId))?.id).toEqual(
      SEARCH_ID,
    );
    expect((await searches.activeOfSet(first.setId))?.id).toEqual(SEARCH_ID);
    await expect(searches.add(searchAt('search_2'))).rejects.toThrow(
      SearchInProgressError,
    );

    await searches.save(first.turnOff(NOW));
    await searches.add(searchAt('search_2'));

    expect((await searches.activeAtStation(STATION.stationId))?.id.value).toBe(
      'search_2',
    );
    expect(await searches.ofStation(STATION.stationId)).toHaveLength(2);
    expect(await searches.ofTeam(STATION.teamId)).toHaveLength(2);
    expect(
      await searches.findMany([SEARCH_ID, SearchId.of('search_2')]),
    ).toHaveLength(2);
  });

  it('refuses a second active search at the station inside a transaction, and the transaction carries on', async () => {
    await searches.add(aSearch());

    const active = await context.inTransaction(async () => {
      await expect(searches.add(searchAt('search_2'))).rejects.toThrow(
        SearchInProgressError,
      );

      return searches.activeAtStation(STATION.stationId);
    });

    expect(active?.id).toEqual(SEARCH_ID);
  });

  it('rejects a write from a search that changed, and deletes a stopped one', async () => {
    const started = aSearch();

    await searches.add(started);

    const found = present(await searches.find(SEARCH_ID));

    await searches.save(found.turnOff(NOW));
    await expect(searches.save(found.stationLeft(NOW))).rejects.toThrow(
      SearchVersionConflictError,
    );

    const current = present(await searches.locked(SEARCH_ID));

    await searches.save(current.delete());

    expect(await searches.find(SEARCH_ID)).toBeNull();
  });
});

describe('a finished search whose gate reopened, as stored', () => {
  it('keeps why its gate was stopped, and reads a gate stored without a reason as not stopped', async () => {
    await searches.add(gatingAgain(aSet(10)));
    await database.db.execute(
      sql`update replay_search set gate = gate - 'stoppedFor'`,
    );

    const open = present(await searches.find(SEARCH_ID));

    expect(open.gateStoppedFor).toBeNull();
    expect(open.runsReplays).toBe(true);

    await searches.save(open.turnOff(later(30)));

    const stopped = present(await searches.find(SEARCH_ID));

    expect(stopped.current).toBe('finished');
    expect(stopped.gateStoppedFor).toBe('turned-off');
    expect(stopped.runsReplays).toBe(false);
    expect(stopped.gateShort).toBe(false);
    expect(stopped.pick).toEqual({
      outcome: 'declined',
      reason: 'inconclusive',
      decidedAt: later(30),
    });
    expect(
      await searches.runningReplays({ teamId: STATION.teamId }),
    ).toHaveLength(0);
  });

  it('is found with the searches that still run replays, in its team, line, station and set, and no other is', async () => {
    const waitingOf = (search: Search): Search =>
      Search.rehydrate({
        id: search.id,
        station: search.station,
        setId: search.setId,
        agent: search.agent,
        budget: search.budget,
        objective: search.objective,
        aim: search.aim,
        gate: search.gate,
        split: search.split,
        calibrates: search.calibrates,
        seed: search.seed,
        iterations: search.iterations,
        stage: {
          kind: 'waiting',
          stopReason: 'iterations-spent',
          heldOut: [],
          dropped: [],
        },
        asks: search.asks,
        trigger: search.trigger,
        startedAt: search.startedAt,
        version: 0,
        judgeSpends: [],
      });
    const undecided = (id: string, station = STATION) =>
      finishedUndecided(aSet(10, `set_of_${id}`, station), SearchId.of(id));
    const nextLine = {
      ...STATION,
      lineId: LineId.of('line_2'),
      stationId: StationId.of('station_2'),
    };
    const otherTeam = {
      ...STATION,
      teamId: TeamId.of('team_2'),
      lineId: LineId.of('line_3'),
      stationId: StationId.of('station_3'),
    };

    for (const search of [
      searchAt('seeding'),
      waitingOf(undecided('waiting')),
      undecided('open-gate'),
      gatingAgain(aSet(10, 'set_of_replaying'), SearchId.of('replaying')),
      undecided('next-line', nextLine),
      undecided('other-team', otherTeam),
      // These run nothing more.
      undecided('gate-stopped').judgeChanged(later(5)),
      undecided('gate-short').gateTimedOut(later(40 * DAY_MS)),
      waitingOf(undecided('stopped')).turnOff(later(5)),
    ]) {
      await searches.add(search);
    }

    const found = async (
      scope: Parameters<typeof searches.runningReplays>[0],
    ) =>
      (await searches.runningReplays(scope))
        .map((each) => each.id.value)
        .sort();
    const here = ['open-gate', 'replaying', 'seeding', 'waiting'];

    expect((await searches.find(SearchId.of('gate-short')))?.gateShort).toBe(
      true,
    );
    expect(await found({ teamId: STATION.teamId })).toEqual([
      'next-line',
      ...here,
    ]);
    expect(await found({ lineId: STATION.lineId })).toEqual(here);
    expect(await found({ stationId: STATION.stationId })).toEqual(here);
    for (const id of here) {
      expect(await found({ setId: ReplaySetId.of(`set_of_${id}`) })).toEqual([
        id,
      ]);
    }
    expect(await found({ teamId: otherTeam.teamId })).toEqual(['other-team']);
    expect(
      await found({ setId: ReplaySetId.of('set_of_gate-stopped') }),
    ).toEqual([]);
  });
});

describe('the searches that Spotlight looks at again', () => {
  const DAY_AGO = later(0);

  // Its seed finished, so its agent runs and no replay is left.
  const researching = (id: string): Search =>
    searchAt(id)
      .recordReplayEndState(
        SEED,
        'finished',
        charged(5),
        NOW,
        () => RunId.of(`agent_of_${id}`),
        true,
      )
      .queueRun(RunId.of(`agent_of_${id}`));

  const lookedAt = async () =>
    (await searches.advancing(DAY_AGO)).map((each) => each.id.value).sort();

  it('are also those that ended since that moment while their agent run goes on, and none that ended before it or whose agent run ended', async () => {
    await searches.add(researching('left').turnOff(later(1)));
    await searches.add(researching('long-ago').turnOff(DAY_AGO));
    await searches.add(
      researching('over')
        .turnOff(later(1))
        .recordRunEnd(
          RunId.of('agent_of_over'),
          { failed: true, started: false },
          later(2),
          searchRunIds(),
        ),
    );

    expect((await searches.find(SearchId.of('left')))?.unendedReplays).toEqual(
      [],
    );
    expect(await lookedAt()).toEqual(['left']);
  });

  it('are also those that ended, or whose reopened gate did, since that moment while a replay at its ceiling still has runs', async () => {
    const atItsCeiling = (search: Search, run: 'going' | 'ended'): Replay => {
      const replayId = `seed_of_${search.id.value}`;
      const runId = RunId.of(`run_of_${replayId}`);
      const over = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of(replayId),
        set: aSet(10, search.setId.value).snapshot,
        candidate: candidateOf('live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(3, 'USD'),
        at: NOW,
        by: BY,
        searchId: search.id,
      })
        .reserving(slots(1), () => runId, NOW)
        .spentSoFarAt(usd(3), usd(3), NOW);

      expect(over.current).toBe('ceiling-reached');

      return run === 'going'
        ? over
        : over
            .recordRunEnd(runId, endOf('completed'))
            .measure(runId, measuresOf(1), later(3));
    };
    const gated = ['gate_seed', 'gate_asked'].reduce(
      (search, replayId) =>
        search.recordReplayEndState(
          ReplayId.of(replayId),
          'ceiling-reached',
          charged(1),
          later(100),
          searchRunIds(),
          false,
        ),
      gatingAgain(aSet(10, 'set_of_gate'), SearchId.of('gate')).stop(
        later(100),
        BY,
      ),
    );
    const ended = (search: Search): Search =>
      search.recordRunEnd(
        RunId.of(`agent_of_${search.id.value}`),
        { failed: true, started: false },
        later(2),
        searchRunIds(),
      );

    for (const [search, run] of [
      [ended(researching('stopped').stop(later(60), BY)), 'going'],
      [ended(researching('idle').stop(later(60), BY)), 'ended'],
      [ended(researching('earlier').stop(later(50), BY)), 'going'],
      [gated, 'going'],
    ] as const) {
      await searches.add(search);
      await replays.add(atItsCeiling(search, run));
    }

    const found = await searches.advancing(later(50));

    expect(found.map((each) => each.id.value).sort()).toEqual([
      'gate',
      'stopped',
    ]);
    expect(found.every((each) => each.unendedReplays.length === 0)).toBe(true);
  });
});

describe('replays, candidates and sets a search stores', () => {
  const made = {
    station: STATION,
    address: AT,
    block: StationBlock.of({ key: 'build', name: 'Build', prompt: 'Go.' }),
    fingerprint: FINGERPRINT,
    hashes: HASHES,
    scoring: UNSCORED,
    at: NOW,
  };

  const searched = (id: string, name: string, searchId = SEARCH_ID) =>
    Candidate.fromSearch({
      ...made,
      id: CandidateId.of(id),
      name,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      search: {
        searchId,
        iteration: 1,
        hypothesis: Hypothesis.of('Shorter keeps it on task.'),
        hiding: [],
      },
    });

  it('stores a searched candidate and a planned one with what made them', async () => {
    await candidates.add(searched('candidate_a', 'terse'));
    await candidates.add(
      Candidate.plan({
        ...made,
        id: CandidateId.of('candidate_b'),
        changedFrom: StationChanges.none(LIVE_FINGERPRINT),
        ref: PlannedRef.of({ commit: 'abcdef0', pullRequest: 7 }),
        line: null,
        hooks: ReplayedHooks.none(),
      }),
    );

    const [one, two] = await candidates.findMany([
      CandidateId.of('candidate_a'),
      CandidateId.of('candidate_b'),
    ]);

    expect(one.kind).toBe('searched');
    expect(one.search?.searchId).toEqual(SEARCH_ID);
    expect(one.search?.iteration).toBe(1);
    expect(one.search?.hypothesis.value).toBe('Shorter keeps it on task.');
    expect(one.ref).toBeNull();
    expect(two.kind).toBe('planned');
    expect(two.name.value).toBe('Planned change, PR #7');
    expect(
      two.ref?.equals(PlannedRef.of({ commit: 'abcdef0', pullRequest: 7 })),
    ).toBe(true);
    expect(two.search).toBeNull();
  });

  it('stores which runs a replay replays and the search it belongs to', async () => {
    const set = aSet(4);
    const started = Replay.start({
      judge: A_TEAM_JUDGE,
      id: ReplayId.of('replay_some'),
      set: set.snapshot,
      candidate: searched('candidate_a', 'terse').asReplayed,
      baseline: false,
      ceiling: Money.ceiling(3, 'USD'),
      at: NOW,
      by: BY,
      runSubset: [RunId.of('original_2'), RunId.of('original_0')],
      searchId: SEARCH_ID,
    });

    await replays.add(started);

    const found = await replays.find(ReplayId.of('replay_some'));

    expect(found?.runSubset?.map((each) => each.value)).toEqual([
      'original_2',
      'original_0',
    ]);
    expect(found?.originals.map((each) => each.value)).toEqual([
      'original_0',
      'original_2',
    ]);
    expect(found?.searchId).toEqual(SEARCH_ID);
    expect(await replays.ofSearch(SEARCH_ID)).toHaveLength(1);
  });

  it('finds the live config’s replays of a whole set that ended after a moment, and none still running (DOP-50)', async () => {
    const set = aSet(2);
    const endedOf = (
      id: string,
      candidate = candidateOf('live'),
      runSubset?: readonly RunId[],
    ) =>
      replayedAs(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of(id),
          set: set.snapshot,
          candidate: candidate.asReplayed,
          baseline: false,
          ceiling: Money.ceiling(3, 'USD'),
          at: NOW,
          by: BY,
          runSubset,
        }),
        () => 'completed',
      );
    const done = endedOf('replay_done');

    await replays.add(
      Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_running'),
        set: set.snapshot,
        candidate: candidateOf('live').asReplayed,
        baseline: false,
        ceiling: Money.ceiling(3, 'USD'),
        at: NOW,
        by: BY,
      }),
    );
    await replays.add(done);

    expect(
      (await replays.liveEndedOfSetAfter(set.id, NOW)).map((each) => each.id),
    ).toEqual([ReplayId.of('replay_done')]);
    expect(
      await replays.liveEndedOfSetAfter(set.id, present(done.endedAt)),
    ).toEqual([]);
    expect(
      await replays.liveEndedOfSetAfter(ReplaySetId.of('set_other'), NOW),
    ).toEqual([]);

    // Each ended replay takes the same run slots, so one at a time.
    for (const other of [
      endedOf('replay_searched', candidateOf('searched')),
      endedOf('replay_some', candidateOf('live'), [RunId.of('original_0')]),
    ]) {
      await database.db.execute('truncate replay cascade');
      await replays.add(other);

      expect(await replays.liveEndedOfSetAfter(set.id, NOW)).toEqual([]);
    }
  });

  it('stores the one set kept per station and its last refresh, and finds it due by when it was last refreshed and whether it is full', async () => {
    const kept = ReplaySet.create({
      id: ReplaySetId.of('set_1'),
      station: STATION,
      at: NOW,
    });

    await sets.add(kept);
    await expect(
      sets.add(
        ReplaySet.create({
          id: ReplaySetId.of('set_2'),
          station: STATION,
          at: NOW,
        }),
      ),
    ).rejects.toThrow(StationHasReplaySetError);
    expect(
      (await sets.dueForRefresh(cutoffAt(NOW))).map((each) => each.id.value),
    ).toEqual(['set_1']);

    await sets.save(
      kept.refresh(
        referenced({
          add: aSet(2).entries.map((each) => ({
            runId: each.runId,
            taskId: each.taskId,
            stationId: STATION.stationId,
            unreplayableReason: null,
            reason: null,
            endedAt: NOW,
          })),
          remove: [],
        }),
        NOW,
        SetUsers.none(),
      ),
    );
    const found = present(await sets.ofStation(STATION.stationId));

    expect(found.runs.map((each) => each.value)).toEqual([
      'original_0',
      'original_1',
    ]);
    expect(found.refreshedAt).toEqual(NOW);
    expect(found.lastRefresh?.at).toEqual(NOW);
    expect(found.lastRefresh?.added.map((each) => each.value)).toEqual([
      'original_0',
      'original_1',
    ]);
    expect(await sets.dueForRefresh(cutoffAt(NOW))).toEqual([]);
    expect(
      (await sets.dueForRefresh(cutoffAt(later(1)))).map(
        (each) => each.id.value,
      ),
    ).toEqual(['set_1']);
    expect(
      await sets.dueForRefresh({
        at: NOW,
        before: NOW,
        unfilledBefore: later(1),
        size: 2,
      }),
    ).toEqual([]);
    expect(
      (
        await sets.dueForRefresh({
          at: NOW,
          before: NOW,
          unfilledBefore: later(1),
          size: 3,
        })
      ).map((each) => each.id.value),
    ).toEqual(['set_1']);
  });

  it('finds sets refreshed the longest ago first, never refreshed before all, and none at a gone station', async () => {
    const atStation = (id: string) =>
      ReplaySet.create({
        id: ReplaySetId.of(id),
        station: { ...STATION, stationId: StationId.of(`station_${id}`) },
        at: NOW,
      });

    for (const [id, daysAgo] of [
      ['set_c', 3],
      ['set_a', null],
      ['set_d', 9],
      ['set_b', null],
    ] as const) {
      const created = atStation(id);
      await sets.add(created);
      if (daysAgo !== null) {
        await sets.save(
          created.refresh(
            referenced({ add: [], remove: [] }),
            new Date(NOW.getTime() - daysAgo * DAY_MS),
            SetUsers.none(),
          ),
        );
      }
    }

    const found = async (before: Date) =>
      (await sets.dueForRefresh(cutoffAt(before))).map((each) => each.id.value);

    expect(await found(NOW)).toEqual(['set_a', 'set_b', 'set_d', 'set_c']);
    expect(await found(new Date(NOW.getTime() - 5 * DAY_MS))).toEqual([
      'set_a',
      'set_b',
      'set_d',
    ]);

    const gone = present(await sets.find(ReplaySetId.of('set_a')));
    await sets.save(gone.stationLeft(NOW));

    expect(await found(NOW)).toEqual(['set_b', 'set_d', 'set_c']);
  });

  it('rejects a write from a replay check that changed, and deletes the current one', async () => {
    const set = aSet(2);
    const check = aCheck(set.id);

    await sets.add(set);
    await checks.add(check);

    const found = present(await checks.find(check.id));

    await checks.save(found.recordBaseline());
    await expect(checks.save(found.markBaselineUnavailable())).rejects.toThrow(
      ReplayCheckVersionConflictError,
    );
    await expect(checks.save(found.delete())).rejects.toThrow(
      ReplayCheckVersionConflictError,
    );
    expect((await checks.find(check.id))?.baseline).toBe('found');

    await checks.save(present(await checks.find(check.id)).delete());

    expect(await checks.find(check.id)).toBeNull();
  });
});
