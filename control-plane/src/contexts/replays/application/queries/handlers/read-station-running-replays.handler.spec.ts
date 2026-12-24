import { ReadStationRunningReplaysHandler } from '@replays/application/queries/handlers/read-station-running-replays.handler';
import { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import {
  accessFor,
  FakeSuppliers,
  InMemoryChecks,
  InMemoryReplays,
  PERSON,
} from '@replays/application/services/replays.fake-spec';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import type { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  aBudget,
  aCheck,
  AGENT,
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  measuresOf,
  NOW,
  runIds,
  SEARCH_ID,
  searchRunIds,
  sha256,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import type { CalibrationWait } from '@replays/domain/value-objects/calibration-wait';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const reserved = (replay: Replay, room: number): Replay =>
  replay.reserving(slots(room), runIds(), new Date());

describe('ReadStationRunningReplaysHandler', () => {
  let memory: InMemoryReplays;
  let checks: InMemoryChecks;
  let handler: ReadStationRunningReplaysHandler;
  let price: ConfigPrice | null;
  let status: CalibrationStatus | null;
  let wait: CalibrationWait | null;
  let now: Date;

  const read = (stationId = STATION.stationId.value) =>
    handler.execute(
      new ReadStationRunningReplaysQuery(
        STATION.teamId.value,
        STATION.lineId.value,
        stationId,
        PERSON,
      ),
    );

  beforeEach(() => {
    price = null;
    status = null;
    wait = null;
    now = NOW;
    memory = new InMemoryReplays();
    checks = new InMemoryChecks([], memory.replays);
    handler = new ReadStationRunningReplaysHandler(
      accessFor(memory, new FakeSuppliers()),
      memory.searchRepository,
      checks,
      memory.setRepository,
      { priceOf: async () => price, statusUnderConfigOf: async () => status },
      memory.replayRepository,
      memory.judgeSpendRepository,
      memory.replaySpendRepository,
      {
        of: async (_workspace, names) =>
          new Map(
            names
              .filter((each) => each === 'pattern-a')
              .map((each) => [each, 'Agents skip the CHANGELOG']),
          ),
      },
      { of: async () => wait },
      { now: () => now, sleep: async () => {} },
    );
  });

  it('reads nothing when the station replays nothing', async () => {
    expect(await read()).toEqual({
      search: null,
      calibration: null,
      lastCalibration: null,
      checks: [],
    });
  });

  it('reads a change test while its search runs, with what it was asked to replay', async () => {
    await memory.searchRepository.add(aSearch({ requestedBy: 'user_1' }));

    expect((await read()).search).toEqual({
      searchId: 'search_1',
      trigger: 'request',
      state: 'seeding',
      calibrating: false,
      startedAt: NOW.toISOString(),
      requested: ['asked'],
      askedFor: [],
      spent: { amount: 0, currency: 'USD' },
      ceiling: { amount: 100, currency: 'USD' },
      ladder: [],
      plan: {
        patternTasks: 0,
        otherTasks: 10,
        heldOutTasks: 3,
        repeats: 1,
        seedRepeats: 3,
        candidates: 6,
        // 10 runs of the live config 3 times, 6 candidates on the 7 searched, the 2 best on the 3 held out.
        runs: 78,
        expected: { amount: 62.678538, currency: 'USD' },
        judging: null,
      },
      pattern: null,
    });
  });

  it('prices judging the plan’s runs with a session of the station’s judge (R10-13)', async () => {
    await memory.searchRepository.add(aSearch({ requestedBy: 'user_1' }));
    await memory.setRepository.add(aSet(10));
    price = {
      kind: 'priced',
      perRun: Money.of(0.32, 'USD'),
      p90: Money.of(0.32, 'USD'),
      from: 'replay',
      judging: Money.of(0.25, 'USD'),
    };

    // 78 runs judged once each, at 0.25 USD a session.
    expect((await read()).search?.plan.judging).toEqual({
      amount: 19.5,
      currency: 'USD',
    });
  });

  it('reads the pattern a running search was asked to fix after it started, by its summary (R10-6)', async () => {
    const search = aSearch();
    await memory.searchRepository.add(
      search.ask(
        SearchAsk.of({
          id: CandidateId.of('ask_pattern'),
          name: CandidateName.searched('pattern-a'),
          hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
          requestedBy: null,
          from: search.askIteration,
        }),
      ),
    );

    expect((await read()).search?.requested).toEqual([]);
    expect((await read()).search?.askedFor).toEqual([
      'Agents skip the CHANGELOG',
    ]);
  });

  it('reads an ask no pattern titles by its name (R10-6)', async () => {
    const search = aSearch();
    await memory.searchRepository.add(
      search.ask(
        SearchAsk.of({
          id: CandidateId.of('ask_person'),
          name: CandidateName.searched('in-order'),
          hypothesis: Hypothesis.of('Do the steps in order.'),
          requestedBy: null,
          from: search.askIteration,
        }),
      ),
    );

    const { search: running } = await read();

    expect(running?.requested).toEqual(['in-order']);
    expect(running?.askedFor).toEqual([]);
  });

  it('reads a replay check while its replay is queued or running, and not once it ended', async () => {
    const replay = aReplay();
    await memory.replayRepository.add(replay);
    checks.stored.set('check_1', aCheck());

    expect((await read()).checks).toEqual([
      {
        checkId: 'check_1',
        pullRequest: 42,
        commit: null,
        startedAt: NOW.toISOString(),
        plan: null,
      },
    ]);

    await memory.replayRepository.save(replay.stop(NOW, BY, 'search-ended'));

    expect((await read()).checks).toEqual([]);
  });

  it('reads what a replay check plans to replay, and the line’s ceiling, which its baseline shares (R7-5)', async () => {
    await memory.replayRepository.add(aReplay());
    await memory.setRepository.add(aSet(4));
    checks.stored.set('check_1', aCheck());

    expect((await read()).checks[0]?.plan).toEqual({
      tasks: 4,
      patternTasks: 0,
      repeats: 1,
      baselineRepeats: 3,
      ceiling: { amount: 10, currency: 'USD' },
    });
  });

  it('reads a calibrating search’s spend so far: its seed’s runs while they run, and judging them (R10-10)', async () => {
    const search = aSearch({ calibrates: true });
    await memory.searchRepository.add(search);
    await memory.replayRepository.add(
      reserved(
        aReplay({
          id: 'replay_seed',
          searchId: search.id,
          candidate: candidateOf('live'),
          repeats: 2,
          calibration: true,
          ceiling: 50,
        }),
        2,
      )
        .measure(RunId.of('replay_run_0'), measuresOf(0.5), NOW)
        .measure(RunId.of('replay_run_1'), measuresOf(0.25), NOW),
    );
    await memory.judgeSpendRepository.record({
      workspaceId: STATION.workspaceId,
      purpose: 'replay-judge',
      key: 'session_1',
      searchId: search.id,
      spent: Money.of(0.2, 'USD'),
      at: NOW,
    });

    const running = (await read()).search;

    expect(running?.calibrating).toBe(true);
    expect(running?.spent.amount).toBeCloseTo(0.95);
  });

  it('reads a calibration started outside a search while it replays, with its runs and judging spent so far (R10-10)', async () => {
    const replay = reserved(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
        ceiling: 6,
      }),
      1,
    ).measure(RunId.of('replay_run_0'), measuresOf(0.4), NOW);
    await memory.replayRepository.add(replay);
    await memory.replaySpendRepository.record({
      workspaceId: STATION.workspaceId,
      purpose: 'replay-judge',
      key: 'session_1',
      replayId: replay.id,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
      spent: Money.of(0.23, 'USD'),
      at: NOW,
    });

    expect((await read()).calibration).toEqual({
      replayId: 'replay_calibration',
      startedAt: NOW.toISOString(),
      spent: { amount: 0.63, currency: 'USD' },
      ceiling: { amount: 6, currency: 'USD' },
      pausedAt: null,
      waiting: null,
    });

    await memory.replayRepository.save(replay.stop(NOW, BY, 'search-ended'));

    expect((await read()).calibration).toBeNull();
  });

  it('says what keeps the calibration’s queued judging from starting', async () => {
    await memory.replayRepository.add(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
        ceiling: 6,
      }),
    );
    wait = {
      work: 'judging',
      run: {
        itsTurn: false,
        reason: 'hosts-offline',
        since: NOW,
        quiet: { hosts: ['dev-host'], since: NOW },
        image: null,
        until: null,
        harness: null,
      },
    };

    expect((await read()).calibration?.waiting).toEqual({
      work: 'judging',
      reason: 'hosts-offline',
      since: NOW.toISOString(),
      quiet: { hosts: ['dev-host'], since: NOW.toISOString() },
      image: null,
      until: null,
      harness: null,
    });
  });

  it('reads the calibrating seed of a pattern search its reading cut short as the station’s calibration while it runs on', async () => {
    const set = aSet(10);
    const ended = Search.start({
      id: SEARCH_ID,
      calibrates: true,
      set: set.snapshot,
      agent: AGENT,
      budget: aBudget(),
      objective: 'pattern',
      aim: PatternAim.of({
        code: '{"mode":"failing-tool-call","failure":"f"}',
        shows: 'The run calls bash, and the call fails',
        gate: 'yes',
        tasks: set.entries.slice(0, 3).map((each) => each.taskId),
        runs: [],
      }),
      split: HeldOutSplit.drawn({
        searchId: SEARCH_ID,
        entries: set.entries,
        hash: sha256,
      }),
      seed: {
        candidate: candidateOf('live').asSeed,
        replayId: ReplayId.of('replay_seed'),
      },
      trigger: 'request',
      requests: [],
      asks: [
        SearchAsk.of({
          id: CandidateId.of('ask_pattern'),
          name: CandidateName.searched('pattern'),
          hypothesis: Hypothesis.of('The agents keep failing a bash call.'),
          requestedBy: null,
          from: 1,
        }),
      ],
      at: NOW,
      by: BY,
    }).reproduced(
      { tasks: 3, shown: 1, scored: 6, otherShown: 0, otherScored: 0 },
      NOW,
      searchRunIds(),
    );

    await memory.searchRepository.add(ended);
    await memory.replayRepository.add(
      reserved(
        aReplay({
          id: 'replay_seed',
          searchId: ended.id,
          candidate: candidateOf('live'),
          repeats: 2,
          calibration: true,
          ceiling: 6,
        }),
        1,
      ),
    );

    expect(ended.stopReason).toBe('not-replay-provable');
    expect((await read()).calibration?.replayId).toBe('replay_seed');
  });

  it('keeps what a calibration outside a search cost for a week once it ended, and not while another runs (F10)', async () => {
    const ended = reserved(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
        ceiling: 6,
      }),
      1,
    )
      .measure(RunId.of('replay_run_0'), measuresOf(0.4), NOW)
      .stop(NOW, BY, 'search-ended');
    await memory.replayRepository.add(ended);
    await memory.replaySpendRepository.record({
      workspaceId: STATION.workspaceId,
      purpose: 'replay-judge',
      key: 'session_1',
      replayId: ended.id,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
      spent: Money.of(0.23, 'USD'),
      at: NOW,
    });

    expect(await read()).toMatchObject({
      calibration: null,
      lastCalibration: {
        replayId: 'replay_calibration',
        endedAt: NOW.toISOString(),
        spent: { amount: 0.63, currency: 'USD' },
        ceiling: { amount: 6, currency: 'USD' },
      },
    });

    const running = aReplay({
      id: 'replay_calibration_2',
      candidate: candidateOf('live'),
      repeats: 2,
      calibration: true,
      ceiling: 6,
    });
    await memory.replayRepository.add(running);

    expect((await read()).lastCalibration).toBeNull();

    await memory.replayRepository.save(running.stop(NOW, BY, 'search-ended'));
    now = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1_000);

    expect((await read()).lastCalibration).toBeNull();
  });

  // r11-a Code Review (R11-P3-16): 01f62479 stopped at its ceiling with no reading, yet read "Calibrated the station".
  it('says a calibration paused at its ceiling, then stopped short of a reading, and one that read too few tasks, and one whose runs read the station since it ended (R11-P3-16)', async () => {
    const atCeiling = reserved(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
        ceiling: 0.3,
      }),
      1,
    ).measure(RunId.of('replay_run_0'), measuresOf(0.4), NOW);
    await memory.replayRepository.add(atCeiling);

    // A calibration pauses at its ceiling, showing as the station's running calibration until it ends.
    expect(atCeiling.current).toBe('paused');
    expect((await read()).calibration?.pausedAt).toBe(NOW.toISOString());

    // Stopped while paused, it ended short of a reading.
    await memory.replayRepository.save(atCeiling.stop(NOW, BY, 'requested'));
    expect((await read()).calibration).toBeNull();
    expect((await read()).lastCalibration).toMatchObject({
      outcome: 'unread',
      rates: null,
    });

    await memory.setRepository.add(aSet(10));
    status = partial<CalibrationStatus>({
      kind: 'too-few',
      measuring: null,
      calibration: partial<StationCalibration>({ measuredAt: NOW }),
    });

    expect((await read()).lastCalibration?.outcome).toBe('unread');

    status = partial<CalibrationStatus>({
      kind: 'tracks-live',
      measuring: null,
      calibration: partial<StationCalibration>({ measuredAt: NOW }),
    });

    expect((await read()).lastCalibration?.outcome).toBe('read');
  });

  it('keeps no cost for a replay of the live config that calibrates nothing (F10)', async () => {
    await memory.replayRepository.add(
      aReplay({ candidate: candidateOf('live'), ceiling: 6 }).stop(
        NOW,
        BY,
        'search-ended',
      ),
    );

    expect((await read()).lastCalibration).toBeNull();
  });

  it('refuses a station the caller does not see', async () => {
    await expect(read('station_elsewhere')).rejects.toBeInstanceOf(
      ApplicationError,
    );
  });
});
