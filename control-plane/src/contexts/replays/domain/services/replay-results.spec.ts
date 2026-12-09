import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  ranToEnd,
  REFERENCE_MET,
  replayedAs,
  replayFor,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  chanceWorse,
  taskComparisons,
  totalsOf,
  usageChangeOf,
  usageMeansOf,
} from '@replays/domain/services/replay-results';
import {
  ChangeChecks,
  type StackState,
} from '@replays/domain/value-objects/change-checks.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const run = (at: number) => RunId.of(`replay_run_${at}`);

type Ran = 'passed' | 'failed-check' | 'failed-run' | 'unchecked' | 'unjudged';

const checksOf = (state: StackState) =>
  ChangeChecks.of([
    {
      repository: 'api',
      state,
      skip: null,
      failedAt: state === 'failed' ? ['the whole change'] : [],
      spent: ModelSpent.of([], 0),
    },
  ]);

const ranToEndHow = (
  replay: Replay,
  at: number,
  how: Ran,
  cost: number,
  judged: boolean,
) => {
  const confirmed = replay
    .confirm(run(at), FINGERPRINT, NOW)
    .recordRunEnd(
      run(at),
      endOf(how === 'failed-run' ? 'failed' : 'completed'),
    );
  const reviewed = confirmed.recordReview(
    run(at),
    how === 'passed' || how === 'unjudged'
      ? checksOf('passed')
      : how === 'failed-check'
        ? checksOf('failed')
        : ChangeChecks.of([]),
    null,
    later(60_000),
  );

  const measured = reviewed.measure(run(at), measuresOf(cost), later(61_000));

  if (how === 'unjudged') {
    return measured.recordJudgingFailure(
      run(at),
      'no-reference',
      later(62_000),
      BY,
    );
  }

  return judged
    ? measured.recordVerdict(run(at), REFERENCE_MET, later(62_000))
    : measured;
};

const ran = (
  id: string,
  runs: readonly Ran[],
  costs: readonly number[],
  baseline = false,
  judge: JudgeCriteria | null = null,
) =>
  runs.reduce(
    (replay, how, at) =>
      ranToEndHow(replay, at, how, costs[at] ?? 1, judge === null),
    aReplay({
      id,
      count: runs.length,
      ceiling: 100,
      baseline,
      candidate: candidateOf(
        baseline ? 'live' : 'searched',
        `candidate_${id}`,
        judge,
      ),
    }).reserving(slots(runs.length), runIds(), new Date()),
  );

const scoredAs = (score: number, passThreshold = 0.75) =>
  JudgeVerdict.of({
    claimResults: [2, 3, 4, 5].map((each) => score >= each),
    claims: ['One.', 'Two.', 'Three.', 'Four.'],
    passThreshold,
    model: 'judge/model',
    reference: true,
    reasons: [
      { text: 'It drains the queue.', steps: [3], hunks: [], claim: 0 },
    ],
    guidance: null,
  });

describe('totalsOf', () => {
  it('counts what it spent in other currencies and the calls nobody priced, beside what counts against the ceiling', () => {
    const replay = aReplay({ count: 3, ceiling: 100 })
      .reserving(slots(3), runIds(), new Date())
      .confirm(run(0), FINGERPRINT, NOW)
      .confirm(run(1), FINGERPRINT, NOW)
      .confirm(run(2), FINGERPRINT, NOW)
      .measure(run(0), measuresOf(1), later(1))
      .measure(run(1), measuresOf(2, 60_000, 10, 'EUR'), later(1))
      .measure(run(2), measuresOf(null), later(1))
      .recordReview(
        run(0),
        checksOf('passed'),
        ModelSpent.of([Money.of(0.5, 'USD'), Money.of(0.3, 'GBP')], 2),
        later(2),
      );
    const totals = totalsOf(replay.outcome());

    expect(totals.spent).toEqual(Money.of(1.5, 'USD'));
    expect(totals.spentElsewhere).toEqual([
      Money.of(2, 'EUR'),
      Money.of(0.3, 'GBP'),
    ]);
    expect(totals.unpricedCalls).toBe(3);
  });

  it('counts endings, adds up cost, steps and time, and takes their medians', () => {
    const replay = ran(
      'replay_1',
      ['passed', 'failed-run', 'unchecked'],
      [1, 2, 4],
    );
    const totals = totalsOf(replay.outcome());

    expect(totals.entries).toBe(3);
    expect(totals.ended).toBe(3);
    expect(totals.endings.completed).toBe(2);
    expect(totals.endings.failed).toBe(1);
    expect(totals.spent.amount).toBe(7);
    expect(totals.steps).toBe(30);
    expect(totals.medianSteps).toBe(10);
    expect(totals.ms).toBe(180_000);
    expect(totals.medianMs).toBe(60_000);
    expect(totals.unpriced).toBe(0);
  });

  it('rates success over the scored entries only, counting the unscored apart', () => {
    const totals = totalsOf(
      ran(
        'replay_1',
        ['passed', 'failed-check', 'unjudged', 'passed'],
        [],
      ).outcome(),
    );

    expect(totals.scored).toBe(3);
    expect(totals.unscored).toBe(1);
    expect(totals.succeeded).toBe(2);
    expect(totals.successRate).toBeCloseTo(2 / 3);
  });

  it('totals only the runs it receives, when it receives some', () => {
    const replay = ran(
      'replay_1',
      ['passed', 'failed-run', 'passed', 'failed-check'],
      [1, 2, 4, 8],
    );
    const totals = totalsOf(replay.outcome(), [
      RunId.of('original_0'),
      RunId.of('original_1'),
    ]);

    expect(totals.entries).toBe(2);
    expect(totals.scored).toBe(2);
    expect(totals.successRate).toBe(0.5);
    expect(totals.spent.amount).toBe(3);
    expect(
      totalsOf(replay.outcome(), [RunId.of('original_2')]).successRate,
    ).toBe(1);
    expect(totalsOf(replay.outcome()).spent.amount).toBe(15);
  });

  it('counts runs whose cost was not reported as unpriced', () => {
    const replay = aReplay({ count: 1 })
      .reserving(slots(1), runIds(), new Date())
      .measure(run(0), measuresOf(null), NOW);

    expect(totalsOf(replay.outcome()).ended).toBe(0);
  });
});

describe('taskComparisons', () => {
  it('sets each task against the baseline, with deltas once both ended, and no regression from one attempt against one', () => {
    const baseline = ran(
      'baseline',
      ['passed', 'passed', 'failed-run'],
      [1, 1, 1],
      true,
    );
    const candidate = ran(
      'candidate',
      ['passed', 'failed-check', 'passed'],
      [0.5, 2, 1],
    );

    const compared = taskComparisons(candidate.outcome(), baseline.outcome());

    expect(compared.map((each) => [each.original, each.regressed])).toEqual([
      ['original_0', false],
      ['original_1', false],
      ['original_2', false],
    ]);
    expect(compared[0]?.costDelta).toBe(-0.5);
    expect(compared[0]?.msDelta).toBe(0);
    expect(compared[0]?.stepsDelta).toBe(0);
    expect(compared[0]?.scoreDelta).toBe(0);
  });

  it('compares the judge’s scores, and takes one lower score against one as noise', () => {
    const judged = (replay: Replay, scores: readonly number[]) =>
      scores.reduce(
        (built, score, at) =>
          built.recordVerdict(run(at), scoredAs(score), later(90_000)),
        replay,
      );
    const baseline = judged(
      ran('baseline', ['passed', 'passed'], [], true, JUDGE),
      [5, 4],
    );
    const candidate = judged(
      ran('candidate', ['passed', 'passed'], [], false, JUDGE),
      [4, 5],
    );

    const compared = taskComparisons(candidate.outcome(), baseline.outcome());

    expect(
      compared.map((each) => [
        each.original,
        each.scoreDelta === null
          ? null
          : Math.round(each.scoreDelta * 100) / 100,
        each.regressed,
        each.candidateSuccess,
      ]),
    ).toEqual([
      ['original_0', -0.2, false, 1],
      ['original_1', 0.2, false, 1],
    ]);
  });

  it('compares no scores the two judged by other rubrics, and says why', () => {
    const judged = (replay: Replay) =>
      replay.recordVerdict(
        run(0),
        JudgeVerdict.of({
          claimResults: [false],
          claims: ['It drains.'],
          passThreshold: 1,
          model: 'judge/model',
          reference: true,
          reasons: [],
          guidance: null,
        }),
        later(90_000),
      );
    const baseline = judged(ran('baseline', ['passed'], [], true, JUDGE));

    expect(
      taskComparisons(
        judged(
          ran(
            'candidate',
            ['passed'],
            [],
            false,
            JudgeCriteria.of({ claims: [...JUDGE.claims, 'More.'] }),
          ),
        ).outcome(),
        baseline.outcome(),
      )[0],
    ).toMatchObject({ scoreDelta: null, scoreUncompared: 'other-rubric' });
    expect(
      taskComparisons(
        judged(ran('candidate', ['passed'], [], false, JUDGE)).outcome(),
        baseline.outcome(),
      )[0],
    ).toMatchObject({ scoreDelta: 0, scoreUncompared: null });
  });

  it('calls nothing a regression that neither side could score', () => {
    const compared = taskComparisons(
      ran('candidate', ['failed-run'], []).outcome(),
      ran('baseline', ['unchecked'], [], true).outcome(),
    );

    expect(compared[0]?.regressed).toBe(false);
  });

  it('calls no task a regression that the candidate could not replay or start, where its baseline passed', () => {
    const unreplayable = aReplay({
      id: 'candidate',
      count: 1,
      ceiling: 100,
      candidate: candidateOf('searched', 'candidate_candidate'),
    })
      .reserving(slots(1), runIds(), new Date())
      .unreplayable(run(0), 'candidate-unfit', NOW);
    const compared = taskComparisons(
      unreplayable.outcome(),
      ran('baseline', ['passed'], [1], true).outcome(),
    );

    expect(compared[0]?.candidateSuccess).toBeNull();
    expect(compared[0]?.regressed).toBe(false);
    expect(totalsOf(unreplayable.outcome()).unscored).toBe(1);
  });

  it('compares only the runs it receives, when it receives some', () => {
    const baseline = ran('baseline', ['passed', 'passed', 'passed'], [], true);
    const candidate = ran(
      'candidate',
      ['failed-run', 'passed', 'failed-run'],
      [],
    );
    const compared = taskComparisons(candidate.outcome(), baseline.outcome(), [
      RunId.of('original_1'),
      RunId.of('original_2'),
    ]);

    expect(compared.map((each) => each.original)).toEqual([
      'original_1',
      'original_2',
    ]);
  });

  it('has nothing to set a task against without a baseline', () => {
    const compared = taskComparisons(
      ran('candidate', ['failed-run'], [1]).outcome(),
      null,
    );

    expect(compared[0]?.baseline).toEqual([]);
    expect(compared[0]?.regressed).toBe(false);
    expect(compared[0]?.costDelta).toBeNull();
  });
});

describe('results with repeats', () => {
  const SET = aSet(4);

  const withRepeats = (
    id: string,
    repeats: number,
    failing: readonly string[],
    live = false,
    verdictOf?: (original: string, repeat: number) => JudgeVerdict,
  ) =>
    replayedAs(
      replayFor(
        SET,
        id,
        live ? 'candidate_live' : 'candidate_proposed',
        null,
        live,
        repeats,
      ),
      (original, repeat) =>
        failing.includes(`${original}#${repeat}`) ? 'failed' : 'completed',
      1,
      'USD',
      verdictOf,
    );

  it('rates one repeat each exactly as the share of scored runs that succeeded', () => {
    const once = withRepeats('replay_once', 1, ['original_0#1']);
    const totals = totalsOf(once.outcome());

    expect(totals.successRate).toBe(present(totals.succeeded) / totals.scored);
    expect(totals.successRate).toBe(0.75);
    expect(totals.tasks).toBe(4);
    expect(totals.tasksScored).toBe(4);
  });

  it('rates each task by the mean of its repeats, then the tasks evenly, with an interval over the tasks', () => {
    const twice = withRepeats('replay_twice', 2, [
      'original_0#1',
      'original_0#2',
      'original_1#2',
    ]);
    const totals = totalsOf(twice.outcome());

    expect(totals.entries).toBe(8);
    expect(totals.scored).toBe(8);
    expect(totals.succeeded).toBe(5);
    expect(totals.tasks).toBe(4);
    expect(totals.tasksScored).toBe(4);
    expect(totals.successRate).toBe((0 + 0.5 + 1 + 1) / 4);
    expect(totals.interval?.rate).toBe(totals.successRate);
    expect(totals.interval?.low).toBeLessThanOrEqual(0.625);
    expect(totals.interval?.high).toBeGreaterThanOrEqual(0.625);
    expect(totalsOf(twice.outcome())).toEqual(totals);
  });

  it('compares task by task, every repeat on each side, regressing only where the candidate is clearly worse than the baseline’s attempts allow', () => {
    const baseline = withRepeats('replay_live', 2, ['original_3#1'], true);
    const candidate = withRepeats('replay_candidate', 2, [
      'original_0#1',
      'original_0#2',
      'original_1#1',
      'original_3#2',
    ]);
    const compared = taskComparisons(candidate.outcome(), baseline.outcome());

    expect(compared).toHaveLength(4);
    expect(
      compared.map((each) => [
        each.original,
        each.candidate.length,
        each.baseline.length,
        each.candidateSuccess,
        each.baselineSuccess,
        each.regressed,
      ]),
    ).toEqual([
      ['original_0', 2, 2, 0, 1, true],
      ['original_1', 2, 2, 0.5, 1, false],
      ['original_2', 2, 2, 1, 1, false],
      ['original_3', 2, 2, 0.5, 0.5, false],
    ]);
    expect(compared[0]?.costDelta).toBe(0);
  });

  it('counts no task as regressed while any of its repeats, on either side, is still out', () => {
    const baseline = withRepeats('replay_live', 1, [], true);
    const reserved = replayFor(
      SET,
      'replay_partial',
      'candidate_proposed',
      null,
      false,
      3,
    ).reserving(slots(12), runIds(), new Date());
    const firstOnly = reserved.entries
      .filter((each) => each.repeat === 1)
      .reduce(
        (built, entry) =>
          ranToEnd(
            built,
            present(entry.run),
            entry.original.value === 'original_0' ? 'failed' : 'completed',
            1,
          ),
        reserved,
      );
    const midway = taskComparisons(
      firstOnly.outcome(),
      baseline.outcome(),
    ).find((each) => each.original === 'original_0');

    expect(midway?.candidateSuccess).toBe(0);
    expect(midway?.baselineSuccess).toBe(1);
    expect(midway?.regressed).toBe(false);

    const done = firstOnly.entries
      .filter((each) => each.repeat > 1)
      .reduce(
        (built, entry) =>
          ranToEnd(
            built,
            present(entry.run),
            entry.original.value === 'original_0' ? 'failed' : 'completed',
            1,
          ),
        firstOnly,
      );

    expect(
      taskComparisons(done.outcome(), baseline.outcome()).find(
        (each) => each.original === 'original_0',
      )?.regressed,
    ).toBe(true);
  });

  it('takes one failed attempt for a regression only against a baseline that succeeded on every one of several attempts', () => {
    const candidate = withRepeats('replay_candidate', 1, ['original_2#1']);
    const regressedAgainst = (baseline: Replay): string[] =>
      taskComparisons(candidate.outcome(), baseline.outcome())
        .filter((each) => each.regressed)
        .map((each) => each.original);

    expect(regressedAgainst(withRepeats('replay_once', 1, [], true))).toEqual(
      [],
    );
    expect(
      regressedAgainst(withRepeats('replay_flaky', 3, ['original_2#3'], true)),
    ).toEqual([]);
    expect(regressedAgainst(withRepeats('replay_live', 3, [], true))).toEqual([
      'original_2',
    ]);
  });

  it('puts the chance that the candidate does worse on a task from both sides’ attempts', () => {
    expect(
      chanceWorse({ successes: 0, trials: 1 }, { successes: 3, trials: 3 }),
    ).toBeCloseTo(0.933, 3);
    expect(
      chanceWorse({ successes: 0, trials: 1 }, { successes: 2, trials: 3 }),
    ).toBeCloseTo(0.8, 3);
    expect(
      chanceWorse({ successes: 1, trials: 1 }, { successes: 0, trials: 3 }),
    ).toBeCloseTo(0.067, 3);
  });

  it('counts a drop in the judge’s score as a regression where the candidate is clearly worse, even where all succeeded, and puts it first', () => {
    const baseline = withRepeats('replay_live', 3, [], true, () =>
      scoredAs(5, 0.25),
    );
    const candidate = withRepeats(
      'replay_candidate',
      3,
      [],
      false,
      (original, repeat) =>
        scoredAs(
          original === 'original_2'
            ? 2
            : original === 'original_1' && repeat === 1
              ? 4
              : 5,
          0.25,
        ),
    );

    expect(
      taskComparisons(candidate.outcome(), baseline.outcome()).map((each) => [
        each.original,
        each.candidateSuccess,
        each.regressed,
      ]),
    ).toEqual([
      ['original_2', 1, true],
      ['original_0', 1, false],
      ['original_1', 1, false],
      ['original_3', 1, false],
    ]);
  });

  it('puts the chance within the rounding of the exact chance for every whole tally up to the most repeats', () => {
    const logFactorial = (whole: number): number =>
      Array.from({ length: Math.max(whole - 1, 0) }, (_, at) =>
        Math.log(at + 2),
      ).reduce((sum, each) => sum + each, 0);
    const logBeta = (one: number, other: number): number =>
      logFactorial(one - 1) +
      logFactorial(other - 1) -
      logFactorial(one + other - 1);
    const exactly = (
      ours: { successes: number; trials: number },
      theirs: { successes: number; trials: number },
    ): number => {
      const ourSuccesses = 1 + ours.successes;
      const ourFailures = 1 + ours.trials - ours.successes;
      const theirFailures = 1 + theirs.trials - theirs.successes;

      return Array.from(
        { length: 1 + theirs.successes },
        (_, each) =>
          Math.exp(
            logBeta(ourSuccesses + each, ourFailures + theirFailures) -
              logBeta(1 + each, theirFailures) -
              logBeta(ourSuccesses, ourFailures),
          ) /
          (theirFailures + each),
      ).reduce((sum, each) => sum + each, 0);
    };
    const tallies = Array.from({ length: 6 }, (_, trials) =>
      Array.from({ length: trials + 1 }, (_, successes) => ({
        successes,
        trials,
      })),
    ).flat();

    for (const ours of tallies) {
      for (const theirs of tallies) {
        expect(
          Math.abs(chanceWorse(ours, theirs) - exactly(ours, theirs)),
        ).toBeLessThan(1e-5);
      }
    }
  });

  it('puts a chance on tallies far beyond the most repeats', () => {
    expect(
      chanceWorse(
        { successes: 400, trials: 1000 },
        { successes: 600, trials: 1000 },
      ),
    ).toBeCloseTo(1, 6);
  });

  it('takes a judge’s score as that share of a success', () => {
    expect(
      chanceWorse({ successes: 0.25, trials: 1 }, { successes: 1, trials: 1 }),
    ).toBeLessThan(0.9);
    expect(
      chanceWorse({ successes: 0.75, trials: 3 }, { successes: 3, trials: 3 }),
    ).toBeGreaterThan(0.9);
  });

  it('takes a chance of exactly 90% for noise, whatever the rounding', () => {
    const candidate = withRepeats('replay_candidate', 1, ['original_2#1']);
    const baseline = withRepeats('replay_live', 2, [], true);

    expect(
      chanceWorse({ successes: 0, trials: 1 }, { successes: 2, trials: 2 }),
    ).toBeCloseTo(0.9, 6);
    expect(
      taskComparisons(candidate.outcome(), baseline.outcome()).some(
        (each) => each.regressed,
      ),
    ).toBe(false);
  });
});

describe('usageMeansOf and usageChangeOf', () => {
  const run = (harness: number | null, metered: number | null, ms: number) => ({
    steps: 10,
    errors: null,
    ms,
    harnessCost: harness === null ? null : Money.of(harness, 'USD'),
    meteredCalls: metered === null ? 0 : 1,
    meteredCost: metered === null ? null : Money.of(metered, 'USD'),
    tokens: 1_000,
  });

  it('means total cost and metered cost over the same priced runs, and counts those runs apart from the runs with usage', () => {
    expect(
      usageMeansOf(
        [run(1, 0.2, 60_000), run(null, 0.4, 30_000), run(0.6, null, 45_000)],
        'USD',
      ),
    ).toEqual({
      runs: 3,
      pricedRuns: 2,
      totalCost: Money.of(0.9, 'USD'),
      meteredCost: Money.of(0.1, 'USD'),
      tokens: 1_000,
      ms: 45_000,
    });
  });

  it('says how the candidate’s mean run differs from the baseline’s', () => {
    const candidate = usageMeansOf([run(1, 0.2, 40_000)], 'USD');
    const baseline = usageMeansOf([run(1.5, null, 60_000)], 'USD');
    const change = usageChangeOf(candidate, baseline);

    expect(change.totalCost?.amount).toBeCloseTo(-0.3);
    expect(change.meteredCost?.amount).toBeCloseTo(0.2);
    expect(change).toMatchObject({ tokens: 0, ms: -20_000 });
  });

  it('gives no cost change where either side has runs with usage but no known price, as the means would cover other runs', () => {
    const priced = usageMeansOf(
      [run(1, 0.2, 40_000), run(1, 0.2, 40_000)],
      'USD',
    );
    const partlyPriced = usageMeansOf(
      [run(1.5, null, 60_000), run(null, null, 60_000)],
      'USD',
    );
    const unpriced = usageMeansOf([run(null, null, 60_000)], 'USD');

    for (const [candidate, baseline] of [
      [priced, partlyPriced],
      [partlyPriced, priced],
      [priced, unpriced],
      [unpriced, unpriced],
    ] as const) {
      expect(usageChangeOf(candidate, baseline)).toMatchObject({
        totalCost: null,
        meteredCost: null,
        tokens: 0,
      });
    }
  });
});
