import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { ReadStationCalibrationHandler } from '@replays/application/queries/handlers/read-station-calibration.handler';
import { ReadStationCalibrationQuery } from '@replays/application/queries/read-station-calibration.query';
import {
  accessFor,
  calibrationsFor,
  CLOCK,
  FakeInsights,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  PERSON,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import {
  aReplay,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  CONCLUDING_VERDICT,
  later,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { beforeEach, describe, expect, it } from 'vitest';

const TASKS = 6;

// Every run of the calibration misses a claim; each one handed the answer meets them all.
const passingAll = (replay: Replay): Replay => {
  const verdict = JudgeVerdict.of({
    ...CONCLUDING_VERDICT,
    claimResults: [true, true],
  });
  const ended = concludedAll(replay, { judged: false });
  const passed = ended.entries.reduce(
    (built, each) =>
      built.recordVerdict(present(each.run), verdict, later(63_000)),
    ended,
  );

  passed.pullEvents();

  return passed;
};

describe('ReadStationCalibrationHandler', () => {
  let memory: InMemoryReplays;
  let suppliers: FakeSuppliers;
  let handler: ReadStationCalibrationHandler;

  const read = () =>
    handler.execute(
      new ReadStationCalibrationQuery(
        STATION.teamId.value,
        STATION.stationId.value,
        PERSON,
      ),
    );

  const calibrated = async (): Promise<ReplayEnded> => {
    const calibration = concludedAll(
      aReplay({
        id: 'replay_calibration',
        count: TASKS,
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
        ceiling: 100,
      }),
    );

    calibration.pullEvents();
    await memory.replayRepository.add(calibration);

    return new ReplayEnded(
      calibration.id,
      calibration.workspaceId,
      null,
      'finished',
    );
  };

  const answerReplayStarted = async (): Promise<Replay> => {
    const insights = new FakeInsights();

    for (const { runId } of aSet(TASKS).entries) {
      insights.accepted.add(runId.value);
    }

    await new StartOracleReplay(
      memory.setRepository,
      memory.replayRepository,
      memory.candidateRepository,
      memory.searchRepository,
      suppliers.configs,
      suppliers.dispatch,
      insights,
      IDS,
      CLOCK,
      TRANSACTION,
      judgesReading(),
    ).baselineEnded(await calibrated());

    return present([...memory.replays.values()].find((each) => each.isOracle));
  };

  beforeEach(async () => {
    memory = new InMemoryReplays();
    suppliers = new FakeSuppliers();
    await memory.setRepository.add(aSet(TASKS));
    await memory.candidateRepository.add(candidateOf('live'));
    handler = new ReadStationCalibrationHandler(
      accessFor(memory, suppliers),
      calibrationsFor(memory, suppliers),
      judgesReading(),
      new SetHealths(
        suppliers.configs,
        memory.replayRepository,
        memory.candidateRepository,
      ),
      memory.replayRepository,
      memory.replaySpendRepository,
    );
  });

  it('reads no replay with the answer when a calibration started none', async () => {
    await calibrated();

    expect((await read()).oracle).toBeNull();
  });

  it('reads the replay with the answer while it runs, at a station never searched', async () => {
    const replay = await answerReplayStarted();

    expect(memory.searches.size).toBe(0);
    expect((await read()).oracle).toEqual({
      replayId: replay.id.value,
      candidateId: replay.candidateId.value,
      repeats: 2,
      state: 'queued',
      referenceReplayId: 'replay_calibration',
      referenceState: 'finished',
      answered: TASKS,
      live: null,
      withAnswer: null,
      gain: null,
      roomToImprove: null,
      startedAt: replay.startedAt.toISOString(),
      endedAt: null,
      spent: { amount: 0, currency: 'USD' },
      ceiling: { amount: 100, currency: 'USD' },
    });
  });

  it('reads what the finished replay measured and what it cost, judging included', async () => {
    const replay = passingAll(await answerReplayStarted());

    await memory.replayRepository.save(replay);
    await memory.replaySpendRepository.record({
      workspaceId: replay.workspaceId,
      purpose: 'change-judging',
      key: 'judging_1',
      replayId: replay.id,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
      spent: Money.of(0.5, 'USD'),
      at: NOW,
    });

    expect(replay.charged.amount).toBeGreaterThan(0);
    expect((await read()).oracle).toMatchObject({
      replayId: replay.id.value,
      state: 'finished',
      live: 0,
      withAnswer: 1,
      gain: { gain: 1, tasks: TASKS },
      roomToImprove: true,
      endedAt: present(replay.endedAt).toISOString(),
      spent: {
        amount: replay.charged.plus(Money.of(0.5, 'USD')).amount,
        currency: 'USD',
      },
    });
  });

  it('reads a replay that stopped as stopped, with no result', async () => {
    const replay = await answerReplayStarted();

    await memory.replayRepository.save(replay.stop(NOW, BY, 'search-ended'));

    expect((await read()).oracle).toMatchObject({
      replayId: replay.id.value,
      state: 'stopped',
      withAnswer: null,
      roomToImprove: null,
      endedAt: NOW.toISOString(),
    });
  });
});
