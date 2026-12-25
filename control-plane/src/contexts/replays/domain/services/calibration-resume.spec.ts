import {
  type CalibrationResume,
  calibrationPauseOf,
  calibrationResumeOf,
  type PausedCalibration,
  type ResumeTerms,
} from '@replays/domain/services/calibration-resume';
import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import { judgingCost } from '@replays/domain/services/judging-price';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { describe, expect, it } from 'vitest';

const USD = (amount: number) => Money.of(amount, 'USD');

const JUDGE = 'anthropic/claude-opus-5-5';

const PRICE: ConfigPrice = {
  kind: 'priced',
  perRun: USD(0.25),
  p90: USD(0.25),
  from: 'replay',
  judging: USD(0.05),
};

// Ten tasks twice: twenty runs, ten of them replayed and judged before its ceiling stopped it.
const PAUSED: PausedCalibration = {
  runs: 20,
  tasks: 10,
  runsLeft: 10,
  judgedRuns: 10,
  measuredRuns: 10,
  runsSpent: USD(2.5),
  judgingSpent: USD(0.5),
  judgedBy: JUDGE,
};

const written = (ceiling: number) =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling,
    currency: 'USD',
    minGain: 0.05,
  });

const sized = () =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized: true,
  });

const inEuros = () =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'EUR',
    minGain: 0.05,
  });

const monthOf = (ceiling: number, left: number) => ({
  ceiling: USD(ceiling),
  left: USD(left),
});

const terms = (more: Partial<ResumeTerms> = {}): ResumeTerms => ({
  paused: PAUSED,
  sameConfig: true,
  sameRubric: true,
  judge: JUDGE,
  judging: true,
  threshold: written(3),
  price: PRICE,
  month: null,
  search: null,
  renews: null,
  searching: false,
  ...more,
});

// The rest: the ten runs left, and the forty judgings of twenty runs twice and ten tasks' own work, less the ten it had.
const REST_RUNS = plannedRunsCost(
  { perRun: USD(0.25), p90: USD(0.25) },
  10,
).roundedUpToCent();
const REST_JUDGING = judgingCost(USD(0.05), 20 * 2 + 10 - 10);
const NEEDED = REST_RUNS.plus(REST_JUDGING);

const resumed = (decision: CalibrationResume) =>
  decision.kind === 'resumes' ? decision : null;

describe('calibrationResumeOf', () => {
  it('ends it stale once the station’s config or scoring changed while it was paused', () => {
    expect(calibrationResumeOf(terms({ sameConfig: false }))).toEqual({
      kind: 'stale',
    });
    expect(calibrationResumeOf(terms({ sameRubric: false }))).toEqual({
      kind: 'stale',
    });
  });

  it('reads another rubric version under another judge as the judge’s change, and under none as judging held', () => {
    expect(
      calibrationResumeOf(terms({ sameRubric: false, judge: 'openai/gpt-6' })),
    ).toEqual({ kind: 'judge-changed' });
    expect(
      calibrationResumeOf(
        terms({ sameRubric: false, judge: null, judging: false }),
      ),
    ).toEqual({ kind: 'waits' });
  });

  it('ends it judge-changed once the team’s judge changed while it was paused, before anything else is weighed', () => {
    expect(
      calibrationResumeOf(
        terms({ judge: 'openai/gpt-6', judging: false, price: null }),
      ),
    ).toEqual({ kind: 'judge-changed' });
  });

  it('waits while judging is held, a search measures the station, or the line has no replay_check', () => {
    expect(calibrationResumeOf(terms({ judging: false })).kind).toBe('waits');
    expect(calibrationResumeOf(terms({ searching: true })).kind).toBe('waits');
    expect(calibrationResumeOf(terms({ threshold: null })).kind).toBe('waits');
  });

  it('says what its budget waits for, also while a search measures the station, and that search once the budget allows the rest', () => {
    expect(calibrationPauseOf(terms({ searching: true }))).toMatchObject({
      kind: 'ceiling',
      ceiling: Money.ceiling(3, 'USD'),
    });
    expect(
      calibrationPauseOf(terms({ searching: true, threshold: written(50) })),
    ).toEqual({ kind: 'search' });
    expect(calibrationPauseOf(terms({ threshold: written(50) }))).toBeNull();
    expect(
      calibrationPauseOf(terms({ judge: null, judging: false })),
    ).toBeNull();
  });

  it('stays paused, unpriced, while no run of the live config is priced in its currency', () => {
    expect(calibrationResumeOf(terms({ price: { kind: 'unpriced' } }))).toEqual(
      { kind: 'paused', pause: { kind: 'unpriced' } },
    );
    expect(calibrationResumeOf(terms({ threshold: inEuros() }))).toEqual({
      kind: 'paused',
      pause: { kind: 'unpriced' },
    });
  });

  it('asks a written ceiling to be raised to what it spent and what the rest needs, and resumes once it is', () => {
    const decision = calibrationResumeOf(terms({ threshold: written(3) }));
    const total = Money.ceiling(
      Math.ceil(USD(3).plus(NEEDED).amount - 1e-9),
      'USD',
    );

    expect(decision).toMatchObject({
      kind: 'paused',
      pause: {
        kind: 'ceiling',
        raiseTo: total,
        ceiling: Money.ceiling(3, 'USD'),
      },
    });
    expect(
      decision.kind === 'paused' && decision.pause.kind === 'ceiling'
        ? decision.pause.raise?.to
        : null,
    ).toEqual(total);

    const raised = resumed(
      calibrationResumeOf(terms({ threshold: written(total.amount) })),
    );

    // The written ceiling stays as Terraform set it; the rest pays only for the runs left and the judging they lack.
    expect(raised?.ceiling).toEqual(total);
    expect(raised?.needed).toEqual(NEEDED);
    expect(raised?.judgingPart).toEqual(USD(0.5).plus(REST_JUDGING));
  });

  it('raises a sized ceiling itself once the line’s month holds the rest', () => {
    const roomy = resumed(
      calibrationResumeOf(
        terms({ threshold: sized(), month: monthOf(100, 50) }),
      ),
    );

    // What it spent and the rest, as a whole amount: one full calibration, not one and a half.
    expect(roomy?.ceiling).toEqual(
      Money.ceiling(Math.ceil(USD(3).plus(NEEDED).amount - 1e-9), 'USD'),
    );
    expect(roomy?.needed).toEqual(NEEDED);
  });

  it('takes up the share of the rest whose judging the month holds now, and pauses there for the month to renew', () => {
    // Forty judgings at 0.05 USD need 2 USD; the month holds half of it.
    const part = resumed(
      calibrationResumeOf(
        terms({ threshold: sized(), month: monthOf(100, 1) }),
      ),
    );

    expect(part?.judgingPart).toEqual(USD(0.5).plus(USD(1)));
    expect(part?.ceiling).toEqual(
      Money.ceiling(
        Math.ceil(
          USD(3)
            .plus(Money.of(Math.floor(REST_RUNS.amount * 50) / 100, 'USD'))
            .plus(USD(1)).amount - 1e-9,
        ),
        'USD',
      ),
    );
  });

  it('waits on the month while what is left holds no task’s judging, or the whole month never holds what the rest expects', () => {
    expect(
      calibrationResumeOf(
        terms({ threshold: sized(), month: monthOf(100, 0.1) }),
      ),
    ).toMatchObject({
      kind: 'paused',
      pause: { kind: 'month', needed: REST_JUDGING, left: USD(0.1) },
    });
    expect(
      calibrationResumeOf(terms({ threshold: sized(), month: monthOf(1, 1) }))
        .kind,
    ).toBe('paused');
  });

  it('prices the judging left by the calibration’s own sessions when the station’s judge is unpriced, and none without any', () => {
    const decision = resumed(
      calibrationResumeOf(
        terms({ threshold: written(50), price: { ...PRICE, judging: null } }),
      ),
    );

    // Its ten judged runs cost 0.50 USD: the forty sessions left are priced at 0.05 USD each.
    expect(decision?.needed).toEqual(NEEDED);
    expect(decision?.judgingPart).toEqual(USD(0.5).plus(REST_JUDGING));

    const unjudged = resumed(
      calibrationResumeOf(
        terms({
          threshold: written(50),
          price: { ...PRICE, judging: null },
          paused: { ...PAUSED, judgingSpent: USD(0) },
        }),
      ),
    );

    expect(unjudged?.needed).toEqual(REST_RUNS);
  });

  it('prices the runs left at no less than its own runs cost, as it starts none that its ceiling does not hold at that cost', () => {
    const dearer = (ceiling: number) =>
      calibrationResumeOf(
        terms({
          paused: {
            ...PAUSED,
            runs: 4,
            tasks: 2,
            runsLeft: 1,
            judgedRuns: 3,
            measuredRuns: 3,
            runsSpent: USD(7.5),
            judgingSpent: USD(0),
          },
          price: {
            kind: 'priced',
            perRun: USD(1),
            p90: USD(1),
            from: 'replay',
            judging: null,
          },
          threshold: written(ceiling),
        }),
      );

    expect(dearer(9)).toMatchObject({
      kind: 'paused',
      pause: { kind: 'ceiling', raiseTo: USD(10) },
    });
    expect(dearer(10)).toMatchObject({ kind: 'resumes', needed: USD(2.5) });
  });

  it('waits for a ceiling above what it spent when only judging by an unpriced judge is left', () => {
    const unjudged = (ceiling: number) =>
      calibrationResumeOf(
        terms({
          paused: {
            ...PAUSED,
            runsLeft: 0,
            judgedRuns: 0,
            measuredRuns: 20,
            runsSpent: USD(9),
            judgingSpent: USD(0),
          },
          price: { ...PRICE, judging: null },
          threshold: written(ceiling),
        }),
      );

    expect(unjudged(9)).toMatchObject({
      kind: 'paused',
      pause: { kind: 'ceiling', raiseTo: USD(10) },
    });
    expect(unjudged(10)).toMatchObject({ kind: 'resumes' });
  });

  it('names the line’s monthly_ceiling that holds the rest now, raised by what the month lacks, and offers to raise a written one or write a sized one (R11-P2-86)', () => {
    const renews = new Date('2027-01-01T00:00:00Z');
    const policy = (monthlyCeiling: number | null) =>
      SearchPolicy.of({
        enabled: true,
        monthlyCeiling,
        currency: 'USD',
        ceiling: 10,
        periodMilliseconds: 1,
        onAlert: true,
        cooldownMilliseconds: 1,
        agent: null,
        iterations: null,
        repeats: null,
        objective: null,
        requestsPerDay: 3,
      });
    const pauseUnder = (search: SearchPolicy) =>
      calibrationResumeOf(
        terms({
          threshold: sized(),
          month: monthOf(100, 0.1),
          search,
          renews,
        }),
      );
    // The month lacks the rest's judging less the 0.10 USD left: 100 USD raised by that, rounded up.
    const raiseTo = USD(Math.ceil(100 + REST_JUDGING.amount - 0.1));

    const written = pauseUnder(policy(100));

    expect(written).toMatchObject({
      kind: 'paused',
      pause: { kind: 'month', raiseTo, renews },
    });
    expect(
      written.kind === 'paused' &&
        written.pause.kind === 'month' &&
        written.pause.raise?.toPrimitives(),
    ).toEqual({
      ceiling: 'search_month',
      onStation: false,
      from: 100,
      to: raiseTo.amount,
      currency: 'USD',
    });

    const sizedMonth = pauseUnder(policy(null));

    expect(
      sizedMonth.kind === 'paused' &&
        sizedMonth.pause.kind === 'month' &&
        sizedMonth.pause.raise?.toPrimitives(),
    ).toEqual({
      ceiling: 'search_month',
      onStation: false,
      from: null,
      to: raiseTo.amount,
      currency: 'USD',
    });

    // A month committed past its ceiling has none left: the raise covers what it committed, so the rest fits once merged.
    const overspent = calibrationResumeOf(
      terms({
        threshold: sized(),
        month: { ...monthOf(100, 0), committed: USD(117.56) },
        search: policy(null),
        renews,
      }),
    );

    expect(overspent.kind === 'paused' && overspent.pause).toMatchObject({
      kind: 'month',
      raiseTo: USD(Math.ceil(117.56 + REST_JUDGING.amount)),
    });

    // Room only second judgings hold returns with their verdicts, so nothing is to be raised.
    const awaiting = calibrationResumeOf(
      terms({
        threshold: sized(),
        month: { ...monthOf(100, 0.1), onceJudged: USD(100) },
        search: policy(100),
        renews,
      }),
    );

    expect(awaiting.kind === 'paused' && awaiting.pause).toMatchObject({
      kind: 'month',
      awaitsVerdicts: true,
      raise: null,
    });

    // No renewal helps when even a whole month cannot hold the rest.
    const beyond = calibrationResumeOf(
      terms({
        threshold: sized(),
        month: monthOf(1, 1),
        search: policy(1),
        renews,
      }),
    );

    expect(beyond.kind === 'paused' && beyond.pause).toMatchObject({
      kind: 'month',
      renews: null,
    });
  });
});
