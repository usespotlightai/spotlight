// Whether a measure is better or worse after a change.
//
//   2 of 5 sent back before, 0 of 5 after  // → better
//   2 of 5 before, 0 of 4 after            // → too few runs to say
import { verdictsFrom } from '@insights/domain/services/change-verdict';
import { NO_RUNS } from '@insights/domain/services/run-tally';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const SIDES = [
  { runs: 0, bad: 0, cost: null, currency: null },
  { runs: 4, bad: 0, cost: 4, currency: 'USD' },
  { runs: 4, bad: 4, cost: 40, currency: 'USD' },
  { runs: 5, bad: 0, cost: 5, currency: 'USD' },
  { runs: 5, bad: 2, cost: 5, currency: 'EUR' },
  { runs: 5, bad: 5, cost: 50, currency: 'USD' },
  { runs: 5, bad: 3, cost: null, currency: null },
  { runs: 10, bad: 4, cost: 10, currency: 'USD' },
  { runs: 10, bad: 5, cost: 100, currency: 'EUR' },
] as const;

type Side = (typeof SIDES)[number];

const countsOf = ({ runs, bad, cost, currency }: Side) => ({
  tally: {
    ...NO_RUNS,
    runs,
    failed: bad,
    checksFailed: bad,
    checksPassed: runs - bad,
    merged: runs - bad,
    // Every side has one more run, without a price.
    unpriced: 0,
    cost: cost === null ? null : { amount: cost, currency },
    resolutions: {
      ...NO_RUNS.resolutions,
      sentBack: bad,
      accepted: runs - bad,
    },
  },
  measured: {
    notOther: runs,
    finished: runs,
    finishedTasks: runs,
    usageRecorded: runs,
  },
});

// To a millionth, so that a rate and its sum compare alike.
const rounded = (value: number | null): number | null =>
  value === null ? null : Number(value.toFixed(6));

const changeOf = (
  before: number | null,
  after: number | null,
  priced: boolean,
): string | null => {
  if (before === null || after === null) {
    return null;
  }

  const by = priced ? (after - before) / before : after - before;

  return `${rounded(by)} ${priced ? 'percent' : 'points'}, flat`;
};

const verdictOf = (
  before: number | null,
  after: number | null,
  higherIsBetter: boolean,
): string => {
  if (before === null || after === null) {
    return 'insufficient';
  }
  if (Math.abs(before - after) < 0.000_001) {
    return 'unchanged';
  }

  return after > before === higherIsBetter ? 'better' : 'worse';
};

oracleProperty({
  id: 'insights-measure-verdicts',
  law: {
    statement:
      'A measure is better, worse or unchanged only when each side has at least five measured runs. More accepted and merged is better, and less of everything else. Cost is compared only in one currency. Each shows both values and how it moved, which is neither good nor bad by itself.',
    authority:
      "change-verdict.spec.ts: 'calls a measure better or worse only from enough measured runs on each side', 'says too few runs are measured rather than guess', 'reads merging as a rate of tasks whose pull requests are no longer open', and 'weighs cost only between runs priced in one currency'.",
    limits: 'Not how the runs of each side are counted.',
  },
  owns: [
    'src/contexts/insights/domain/services/change-verdict.ts#verdictsFrom',
    'src/contexts/insights/domain/services/change-verdict.ts#verdictFrom',
    'src/contexts/insights/domain/services/change-verdict.ts#verdictOn',
    'src/contexts/insights/domain/services/change-verdict.ts#readingOfCounts',
  ],
  histories: SIDES.flatMap((before) =>
    SIDES.map((after) => ({ before, after })),
  ),
  label: ({ before, after }) =>
    [before, after]
      .map(
        (each) =>
          `${each.bad} of ${each.runs} for ${each.cost ?? 'no'} ${each.currency ?? 'price'}`,
      )
      .join(', then '),
  resolve: (history) => history,
  model: ({ before, after }) => {
    const bad = (side: Side) => (side.runs === 0 ? null : side.bad / side.runs);
    const good = (side: Side) =>
      side.runs === 0 ? null : 1 - side.bad / side.runs;
    const price = (side: Side) =>
      side.cost === null ? null : side.cost / side.runs;
    const alike = before.currency === after.currency;
    const enough = before.runs >= 5 && after.runs >= 5;
    const told = (
      valueOf: (side: Side) => number | null,
      higherIsBetter: boolean,
      priced = false,
    ) => {
      const [was, now] = [valueOf(before), valueOf(after)];
      const comparable = !priced || alike;

      return {
        before: rounded(was),
        after: rounded(now),
        runs: [before.runs, after.runs],
        currency: priced ? (after.currency ?? before.currency) : null,
        change: comparable ? changeOf(was, now, priced) : null,
        verdict:
          enough && comparable
            ? verdictOf(was, now, higherIsBetter)
            : 'insufficient',
      };
    };
    const worseIfHigher = told(bad, false);
    const betterIfHigher = told(good, true);

    return {
      sent_back_rate: worseIfHigher,
      accepted_rate: betterIfHigher,
      checks_failed_rate: worseIfHigher,
      failed_rate: worseIfHigher,
      merged_rate: betterIfHigher,
      cost_per_run: told(price, false, true),
    };
  },
  driver: noting(({ before, after }, observe) => {
    observe(
      'verdicts',
      Object.fromEntries(
        verdictsFrom(countsOf(before), countsOf(after)).map((each) => [
          each.measure,
          {
            before: rounded(each.before),
            after: rounded(each.after),
            runs: [each.measuredBefore, each.measuredAfter],
            currency: each.currency,
            change:
              each.change &&
              `${rounded(each.change.by)} ${each.change.unit}, ${each.change.tone}`,
            verdict: each.verdict,
          },
        ]),
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'verdicts',
      'five measured runs on each side',
      seen(observations, 'verdicts'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'five measured runs on each side',
      history: { enumerated: 1 },
      corrupt: saying('verdicts', 'nothing'),
    },
  ],
});
