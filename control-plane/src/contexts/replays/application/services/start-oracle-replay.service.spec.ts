import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import {
  CLOCK,
  FakeInsights,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  liveFrom,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import {
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  later,
  LIVE_FINGERPRINT,
  SEARCH_ID,
} from '@replays/domain/replays.fake-spec';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let insights: FakeInsights;

const LIVE = candidateOf('live');

const oracles = () =>
  new StartOracleReplay(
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
  );

const finishedLive = async (
  input: {
    id?: string;
    endedAt?: Date;
    runSubset?: readonly RunId[];
    repeats?: number;
    searchId?: SearchId;
    calibration?: boolean;
    ceiling?: number;
  } = {},
) => {
  const { endedAt, ...asked } = input;
  const replay = concludedAll(
    aReplay({
      id: 'replay_live',
      count: 4,
      candidate: LIVE,
      ...asked,
      ceiling: input.ceiling ?? 10,
    }),
    endedAt ? { endedAt } : {},
  );

  replay.pullEvents();
  await memory.replayRepository.add(replay);

  return new ReplayEnded(
    replay.id,
    replay.workspaceId,
    replay.searchId,
    'finished',
  );
};

const oracleReplays = () =>
  [...memory.replays.values()].filter(
    (each) => memory.candidates.get(each.candidateId.value)?.isOracle === true,
  );

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  insights = new FakeInsights();
  await memory.setRepository.add(aSet(4));
  await memory.candidateRepository.add(LIVE);
});

describe('StartOracleReplay', () => {
  it('replays the live config handed the answer on the runs that have one, once a whole-set live replay finishes', async () => {
    insights.accepted.add('original_0');
    insights.sentBack.add('original_2');

    await oracles().baselineEnded(await finishedLive({ repeats: 2 }));

    const [oracle] = oracleReplays();
    const candidate = memory.candidates.get(oracle.candidateId.value);

    expect(oracleReplays()).toHaveLength(1);
    expect(candidate?.block).toEqual(LIVE.block);
    expect(candidate?.name.value).toMatch(/^With the answer, /);
    expect(oracle.runSubset?.map((each) => each.value)).toEqual([
      'original_0',
      'original_2',
    ]);
    expect(oracle.referenceReplayId?.value).toBe('replay_live');
    expect(oracle.answerTo(RunId.of('original_0'))).toBe('accepted');
    expect(oracle.answerTo(RunId.of('original_2'))).toBe('sent-back');
    expect(oracle.pairwiseReferenceId).toBeNull();
    expect(oracle.repeats).toBe(2);
    expect(oracle.ceiling.amount).toBe(10);
  });

  it('starts nothing when the live config moves on while it is starting', async () => {
    insights.accepted.add('original_0');
    const live = liveFrom(suppliers.configs);
    let calls = 0;
    suppliers.configs.live = async () => {
      calls += 1;
      return calls === 1
        ? live()
        : { ...(await live()), fingerprint: LIVE_FINGERPRINT };
    };

    await oracles().baselineEnded(await finishedLive());

    expect(calls).toBe(2);
    expect(oracleReplays()).toEqual([]);
  });

  it('leaves out runs Work has no answer for, and runs the live replay did not replay', async () => {
    insights.accepted.add('original_0');
    insights.accepted.add('original_1');
    insights.sentBack.add('original_2');
    suppliers.dispatch.unanswerable.add('original_1');

    await oracles().baselineEnded(
      await finishedLive({
        runSubset: [RunId.of('original_0'), RunId.of('original_1')],
      }),
    );

    expect(oracleReplays()).toEqual([]);

    memory.replays.clear();
    await oracles().baselineEnded(await finishedLive());

    expect(oracleReplays()[0]?.runSubset?.map((each) => each.value)).toEqual([
      'original_0',
      'original_2',
    ]);
  });

  it('starts one for each live config, however often its live replays finish', async () => {
    insights.accepted.add('original_0');
    const ended = await finishedLive();

    await oracles().baselineEnded(ended);
    await oracles().baselineEnded(ended);

    expect(oracleReplays()).toHaveLength(1);
  });

  it('tries again after the next live replay when the last one did not finish', async () => {
    insights.accepted.add('original_0');
    const ended = await finishedLive();

    await oracles().baselineEnded(ended);
    const [first] = oracleReplays();
    await memory.replayRepository.save(
      first.stop(later(100_000), BY, 'search-ended'),
    );
    await oracles().baselineEnded(
      await finishedLive({ id: 'replay_next', endedAt: later(200_000) }),
    );

    expect(oracleReplays()).toHaveLength(2);
  });

  it.each([
    [
      'was stopped',
      (each: Replay) => each.stop(later(100_000), BY, 'requested'),
    ],
    [
      'reached its ceiling',
      (each: Replay) =>
        each.spentSoFarAt(each.ceiling, each.ceiling, later(100_000)),
    ],
  ])(
    'starts no second one after the first %s, however late or often the news of an earlier live replay comes',
    async (_ended, end) => {
      insights.accepted.add('original_0');
      const ended = await finishedLive();
      const late = await finishedLive({ id: 'replay_late' });

      await oracles().baselineEnded(ended);
      const [first] = oracleReplays();
      await memory.replayRepository.save(end(first));
      await oracles().baselineEnded(ended);
      await oracles().baselineEnded(late);

      expect(oracleReplays()).toHaveLength(1);
    },
  );

  it('starts no second one for the live replay it answers when the clock of the server that stopped it runs behind', async () => {
    insights.accepted.add('original_0');
    const ended = await finishedLive({ endedAt: later(100_000) });

    await oracles().baselineEnded(ended);
    const [first] = oracleReplays();
    await memory.replayRepository.save(
      first.stop(later(99_000), BY, 'requested'),
    );
    await oracles().baselineEnded(ended);

    expect(oracleReplays()).toHaveLength(1);
  });

  it('starts none for a replay of part of the set, one that did not finish, a config no longer live, or a set with no answers', async () => {
    insights.accepted.add('original_0');
    const partial = await finishedLive({ runSubset: [RunId.of('original_0')] });

    await oracles().baselineEnded(partial);
    await oracles().baselineEnded(
      new ReplayEnded(partial.replayId, partial.workspaceId, null, 'stopped'),
    );

    memory.replays.clear();
    const whole = await finishedLive();
    const live = liveFrom(suppliers.configs);
    suppliers.configs.live = async () => ({
      ...(await live()),
      fingerprint: LIVE_FINGERPRINT,
    });
    await oracles().baselineEnded(whole);

    suppliers.configs.live = live;
    insights.accepted.clear();
    await oracles().baselineEnded(whole);

    expect(oracleReplays()).toEqual([]);
  });

  it('replays the answer after the calibrating seed of a search, and never after a plain seed', async () => {
    insights.accepted.add('original_0');

    await oracles().baselineEnded(
      await finishedLive({ repeats: 3, searchId: SEARCH_ID }),
    );

    expect(oracleReplays()).toEqual([]);

    memory.replays.clear();
    await oracles().baselineEnded(
      await finishedLive({
        repeats: 3,
        searchId: SEARCH_ID,
        calibration: true,
        ceiling: 100,
      }),
    );

    const [oracle] = oracleReplays();

    expect(oracle.referenceReplayId?.value).toBe('replay_live');
    expect(oracle.searchId).toBeNull();
    expect(oracle.repeats).toBe(3);
  });

  it('keeps the answer of a search’s calibrating seed to the share its search planned for it, not what the seed may spend', async () => {
    const search = aSearch({ calibrates: true });
    const seedCeiling = search.plannedReplay(ReplayId.of('replay_seed'), null)
      ?.ceiling.amount;

    insights.accepted.add('original_0');
    memory.searches.set(search.id.value, search);
    await oracles().baselineEnded(
      await finishedLive({
        repeats: 3,
        searchId: SEARCH_ID,
        calibration: true,
        ...(seedCeiling !== undefined ? { ceiling: seedCeiling } : {}),
      }),
    );

    const [oracle] = oracleReplays();

    expect(search.ceilingSplit.oracle.amount).toBeLessThan(seedCeiling ?? 0);
    expect(oracle.ceiling.equals(search.ceilingSplit.oracle)).toBe(true);
  });
});
