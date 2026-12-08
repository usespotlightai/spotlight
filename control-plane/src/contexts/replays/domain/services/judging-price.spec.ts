import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aSet,
  BY,
  candidateOf,
  later,
  replayedAs,
} from '@replays/domain/replays.fake-spec';
import {
  type JudgeSession,
  judgingPriceOf,
  replaysPricingJudge,
} from '@replays/domain/services/judging-price';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(4);
const usd = (amount: number) => Money.of(amount, 'USD');

const replayAt = (id: string, minutes: number): Replay =>
  replayedAs(
    Replay.start({
      id: ReplayId.of(id),
      set: SET.snapshot,
      candidate: candidateOf('live', 'candidate_live').asReplayed,
      baseline: true,
      ceiling: Money.ceiling(100, 'USD'),
      at: later(minutes * 60_000),
      by: BY,
    }),
    () => 'completed',
    0.3,
  );

const runsOf = (replay: Replay): readonly RunId[] =>
  replay.entries.flatMap((each) => (each.run ? [each.run] : []));

const sessionsOn = (replay: Replay, spent: number): readonly JudgeSession[] =>
  runsOf(replay).map((runId) => ({ runId, spent: usd(spent) }));

describe('judgingPriceOf (R10-13)', () => {
  it('prices a session of the judge from the newest replay whose own runs it judged', () => {
    const older = replayAt('replay_older', 0);
    const newer = replayAt('replay_newer', 10);
    const sessions = new Map([
      [older.id.value, sessionsOn(older, 1)],
      [newer.id.value, sessionsOn(newer, 0.25)],
    ]);

    expect(
      judgingPriceOf(
        [older, newer],
        (replay) => sessions.get(replay.id.value) ?? [],
        'USD',
      ),
    ).toEqual(usd(0.25));
  });

  it('ignores sessions that judged no run of the replay, such as a candidate’s or a pair judging', () => {
    const replay = replayAt('replay_live', 0);

    expect(
      judgingPriceOf(
        [replay],
        () => [
          ...sessionsOn(replay, 0.2),
          { runId: RunId.of('run_of_a_candidate'), spent: usd(4) },
          { runId: null, spent: usd(4) },
        ],
        'USD',
      ),
    ).toEqual(usd(0.2));
  });

  it('reads an older replay when the newest judged nothing, but only the newest few, and none in another currency', () => {
    const replays = [0, 10, 20, 30].map((at) => replayAt(`replay_${at}`, at));
    const judgedOnly = (id: string, spent: number) => (replay: Replay) =>
      replay.id.value === id ? sessionsOn(replay, spent) : [];

    expect(
      judgingPriceOf(replays, judgedOnly('replay_10', 0.3), 'USD'),
    ).toEqual(usd(0.3));
    expect(replaysPricingJudge(replays).map((each) => each.id.value)).toEqual([
      'replay_30',
      'replay_20',
      'replay_10',
    ]);
    expect(judgingPriceOf(replays, judgedOnly('replay_0', 0.3), 'USD')).toBe(
      null,
    );
    expect(
      judgingPriceOf(replays, judgedOnly('replay_10', 0.3), 'EUR'),
    ).toBeNull();
  });
});
