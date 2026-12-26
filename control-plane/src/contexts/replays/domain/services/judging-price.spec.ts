import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aSet,
  BY,
  candidateOf,
  JUDGE,
  later,
  replayedAs,
} from '@replays/domain/replays.fake-spec';
import { calibrationJudging } from '@replays/domain/services/comparable-sample';
import {
  type JudgePricing,
  type JudgeSession,
  judgingPriceOf,
  judgingShareOf,
  replaysPricingJudge,
  runsPaidBy,
} from '@replays/domain/services/judging-price';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(4);
const usd = (amount: number) => Money.of(amount, 'USD');

const OTHER_JUDGE = JudgeCriteria.of({ claims: ['It drains the queue.'] });

const replayAt = (
  id: string,
  minutes: number,
  judge: JudgeCriteria = JUDGE,
  candidate = 'candidate_live',
  teamJudge: TeamJudge = A_TEAM_JUDGE,
): Replay =>
  replayedAs(
    Replay.start({
      judge: teamJudge,
      id: ReplayId.of(id),
      set: SET.snapshot,
      candidate: candidateOf('live', candidate, judge).asReplayed,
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

const JUDGE_VERSION = replayAt('replay_judge', 0).rubricVersion;

// The live config's replays alone, as a station has before any config change.
const liveOnly = (live: readonly Replay[]): JudgePricing => ({
  live,
  station: live,
  judge: JUDGE_VERSION,
  judgedBy: null,
});

// What a session costs as a ceiling plans it.
const sessionPriceOf = (
  ...args: Parameters<typeof judgingPriceOf>
): Money | null => judgingPriceOf(...args)?.perSession ?? null;

describe('judgingPriceOf (R10-13)', () => {
  it('prices a session of the judge from the newest replay whose own runs it judged', () => {
    const older = replayAt('replay_older', 0);
    const newer = replayAt('replay_newer', 10);
    const sessions = new Map([
      [older.id.value, sessionsOn(older, 1)],
      [newer.id.value, sessionsOn(newer, 0.25)],
    ]);

    expect(
      sessionPriceOf(
        liveOnly([older, newer]),
        (replay) => sessions.get(replay.id.value) ?? [],
        'USD',
      ),
    ).toEqual(usd(0.25));
  });

  it('ignores sessions that judged no run of the replay, such as a candidate’s or a pair judging', () => {
    const replay = replayAt('replay_live', 0);

    expect(
      sessionPriceOf(
        liveOnly([replay]),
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
      sessionPriceOf(liveOnly(replays), judgedOnly('replay_10', 0.3), 'USD'),
    ).toEqual(usd(0.3));
    expect(
      replaysPricingJudge(liveOnly(replays)).map((each) => each.id.value),
    ).toEqual(['replay_30', 'replay_20', 'replay_10']);
    expect(
      sessionPriceOf(liveOnly(replays), judgedOnly('replay_0', 0.3), 'USD'),
    ).toBe(null);
    expect(
      sessionPriceOf(liveOnly(replays), judgedOnly('replay_10', 0.3), 'EUR'),
    ).toBeNull();
  });

  describe('after a config change, before a replay of the new config is judged (R10-13 follow-up)', () => {
    // Lab / Pricey: the live config changed at v30; the older config's newest calibration had 23 judge sessions at about 0.23 USD.
    const before = replayAt('replay_v29', 0, JUDGE, 'candidate_v29');
    const notYetJudged = replayAt('replay_v30', 10);
    const otherJudge = replayAt(
      'replay_other_judge',
      20,
      OTHER_JUDGE,
      'candidate_other',
    );
    const station = [before, notYetJudged, otherJudge];
    const judgedOnly = (replay: Replay) =>
      replay === before ? sessionsOn(before, 0.23) : [];

    it('prices the judge from the newest replay of another config with the same judge', () => {
      const price = sessionPriceOf(
        { live: [notYetJudged], station, judge: JUDGE_VERSION, judgedBy: null },
        judgedOnly,
        'USD',
      );

      expect(price).toEqual(usd(0.23));
      expect(calibrationJudging(price, 10)).toEqual(usd(11.5));
    });

    it('tries the live config’s replays first', () => {
      expect(
        replaysPricingJudge({
          live: [notYetJudged],
          station,
          judge: JUDGE_VERSION,
          judgedBy: null,
        }).map((each) => each.id.value),
      ).toEqual(['replay_v30', 'replay_v29']);
    });

    it('still tries an older config’s replays when the live config has more than the newest few', () => {
      const live = [10, 20, 30, 40].map((at) => replayAt(`replay_${at}`, at));

      expect(
        replaysPricingJudge({
          live,
          station: [before, ...live],
          judge: JUDGE_VERSION,
          judgedBy: null,
        }).map((each) => each.id.value),
      ).toEqual(['replay_40', 'replay_30', 'replay_20', 'replay_v29']);
    });

    it('never prices it from a replay another judge judged', () => {
      expect(
        sessionPriceOf(
          {
            live: [notYetJudged],
            station,
            judge: otherJudge.rubricVersion,
            judgedBy: null,
          },
          (replay) => (replay === before ? sessionsOn(before, 0.23) : []),
          'USD',
        ),
      ).toBeNull();
      expect(
        sessionPriceOf(
          {
            live: [notYetJudged],
            station,
            judge: JUDGE_VERSION,
            judgedBy: null,
          },
          (replay) =>
            replay === otherJudge ? sessionsOn(otherJudge, 0.9) : [],
          'USD',
        ),
      ).toBeNull();
    });
  });
});

// r11-b Implementation’s 3d050660 was the first calibration on the team’s new judge: priced at the old judge’s sessions, about 0.08 USD, the new judge’s cost about 0.19 USD.
describe('pricing the team’s judge (R11-P1-83)', () => {
  const NEW_JUDGE = TeamJudge.of({
    harness: 'claude-code',
    profile: 'careful',
    model: 'claude-opus-5-5',
    effort: 'medium',
  });
  const oldJudged = replayAt('replay_old_judge', 20);
  const newJudged = replayAt(
    'replay_new_judge',
    10,
    JUDGE,
    'candidate_live',
    NEW_JUDGE,
  );
  const sessions = (replay: Replay): readonly JudgeSession[] =>
    replay === oldJudged
      ? sessionsOn(oldJudged, 0.08)
      : sessionsOn(newJudged, 0.19);
  const pricing = (judgedBy: string | null): JudgePricing => ({
    ...liveOnly([oldJudged, newJudged]),
    judgedBy,
  });

  it('prices the team’s judge from replays it judged, before newer ones another judged', () => {
    expect(
      sessionPriceOf(pricing(NEW_JUDGE.identity), sessions, 'USD'),
    ).toEqual(usd(0.19));
    expect(
      replaysPricingJudge(pricing(NEW_JUDGE.identity)).map(
        (each) => each.id.value,
      ),
    ).toEqual(['replay_new_judge', 'replay_old_judge']);
    expect(sessionPriceOf(pricing(null), sessions, 'USD')).toEqual(usd(0.08));
  });

  // r11-a's code-review stations had no session by the team's new judge, which costs about 2.35 times the old one there.
  it('prices a judge new to the station by its sessions elsewhere on the team before the old judge’s here', () => {
    const elsewhere = replayAt(
      'replay_elsewhere',
      5,
      JUDGE,
      'candidate_live',
      NEW_JUDGE,
    );
    const onlyOld = {
      ...liveOnly([oldJudged]),
      judgedBy: NEW_JUDGE.identity,
      team: [elsewhere],
    };
    const priced = (replay: Replay): readonly JudgeSession[] =>
      replay === elsewhere
        ? sessionsOn(elsewhere, 0.19)
        : sessionsOn(oldJudged, 0.08);

    expect(replaysPricingJudge(onlyOld).map((each) => each.id.value)).toEqual([
      'replay_elsewhere',
      'replay_old_judge',
    ]);
    expect(sessionPriceOf(onlyOld, priced, 'USD')).toEqual(usd(0.19));
    // Without its sessions anywhere, the old judge's here still price it.
    expect(sessionPriceOf({ ...onlyOld, team: [] }, priced, 'USD')).toEqual(
      usd(0.08),
    );
  });

  it('reads the mean session beside the planned one, so an estimate expects the mean', () => {
    const replay = replayAt('replay_mean', 0);
    const spread = [0.1, 0.12, 0.14, 0.4];

    expect(
      judgingPriceOf(
        liveOnly([replay]),
        () =>
          runsOf(replay).map((runId, place) => ({
            runId,
            spent: usd(spread[place % spread.length] ?? 0),
          })),
        'USD',
      )?.mean.amount,
    ).toBeLessThan(0.4);
  });

  it('prices a session at the dearest but the top tenth, not the mean', () => {
    const replay = replayAt('replay_spread', 0);
    // About 0.19 USD a session on average.
    const spread = [0.1, 0.12, 0.14, 0.4];

    expect(
      sessionPriceOf(
        liveOnly([replay]),
        () =>
          runsOf(replay).map((runId, place) => ({
            runId,
            spent: usd(spread[place % spread.length] ?? 0),
          })),
        'USD',
      ),
    ).toEqual(usd(0.4));
  });
});

describe('the price of a judge without a paid session', () => {
  const replay = replayAt('replay_free', 0);

  it('is unknown while its sessions cost nothing, or there are none', () => {
    expect(
      judgingPriceOf(liveOnly([replay]), () => sessionsOn(replay, 0), 'USD'),
    ).toBeNull();
    expect(judgingPriceOf(liveOnly([replay]), () => [], 'USD')).toBeNull();
    expect(judgingPriceOf(liveOnly([]), () => [], 'USD')).toBeNull();
  });
});

describe('runsPaidBy', () => {
  it('counts the runs a spend pays for, a started one whole, and none at no price', () => {
    expect(runsPaidBy(usd(3), usd(1))).toBe(3);
    expect(runsPaidBy(usd(3.5), usd(1))).toBe(4);
    // 0.14 / 0.02 is 7.000000000000001 in floating point.
    expect(runsPaidBy(usd(0.14), usd(0.02))).toBe(7);
    expect(runsPaidBy(usd(0), usd(1))).toBeCloseTo(0);
    expect(runsPaidBy(usd(3), usd(0))).toBe(0);
  });
});

describe('judgingShareOf (R10-21)', () => {
  const share = (perRun: number, perSession: Money | null, sessions = 1) =>
    judgingShareOf({
      perRun: usd(perRun),
      perSession,
      sessionsPerRun: sessions,
    });

  it('is what judging takes beside the runs it judges', () => {
    expect(share(3, usd(1))).toBeCloseTo(0.25);
    expect(share(3, usd(1), 3)).toBeCloseTo(0.5);
  });

  it('is nothing while the judge or a run has no price in one currency, or nothing is judged', () => {
    expect(share(3, null)).toBe(0);
    expect(share(3, Money.of(1, 'EUR'))).toBe(0);
    expect(share(0, usd(1))).toBe(0);
    expect(share(3, usd(1), 0)).toBe(0);
    expect(share(0, usd(0), 0)).toBe(0);
  });
});
