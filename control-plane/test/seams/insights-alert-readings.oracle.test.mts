// What an alert reads: a rate over the last runs that count, against as many before them.
//
//   over 2: sent back, accepted, cancelled, sent back  // → half, with no baseline yet
import {
  measureAround,
  readingOf,
} from '@insights/domain/services/station-measures';
import { AlertRule } from '@insights/domain/value-objects/alert-rule.vo';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunTools } from '@insights/domain/value-objects/run-tools.vo';
import { endedRecord, factsWith, usageOf } from '@insights/runs.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const KINDS = [
  'sent back',
  'accepted',
  'undecided',
  'failed',
  'cancelled',
  'could not start',
] as const;

// For the cost per run, which reads what each run’s harness reported.
const PRICES = {
  'costs 1': usageOf({ amount: 1 }),
  'costs 3': usageOf({ amount: 3 }),
  'no price': usageOf({ amount: null }),
  'no usage': null,
} as const;
const PRICED = ['costs 1', 'costs 3', 'no price', 'no usage'] as const;

type Priced = (typeof PRICED)[number];
type Kind = (typeof KINDS)[number] | Priced;

const isPriced = (kind: Kind): kind is Priced => kind in PRICES;

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

// The later run has the lesser id, so that only the time says which is newer. Of tied ones the id does.
const numberOf = (index: number, tied: boolean): number =>
  tied ? index : 9 - index;

const recordOf = (kind: Kind, index: number, tied: boolean) => {
  const number = numberOf(index, tied);
  const run = endedRecord(`run ${number}`, {
    taskId: `task ${number}`,
    endedAt: at(tied ? 8 : index),
    ending:
      kind === 'failed' || kind === 'could not start'
        ? 'failed'
        : kind === 'cancelled'
          ? 'cancelled'
          : 'completed',
    failure:
      kind === 'failed'
        ? 'exited'
        : kind === 'could not start'
          ? 'unprovisioned'
          : null,
  });

  if (isPriced(kind)) {
    const usage = PRICES[kind];

    return usage === null ? run : run.recordUsage(usage, RunTools.NONE);
  }

  return kind === 'sent back' || kind === 'accepted'
    ? run.recordAction(
        PersonAction.of(
          kind === 'accepted' ? 'accepted' : 'sent-back',
          at(20),
          UserId.of('user_ada'),
        ),
      )
    : run;
};

const RULES = {
  'sent back above': AlertRule.of({
    measure: 'sent_back_rate',
    above: 0.5,
    over: 2,
  }),
  'sent back rises': AlertRule.of({
    measure: 'sent_back_rate',
    risesBy: 0.5,
    over: 2,
  }),
  'failed rises': AlertRule.of({
    measure: 'failed_rate',
    risesBy: 0.5,
    over: 2,
  }),
  'cost above': AlertRule.of({ measure: 'cost_per_run', above: 2, over: 2 }),
} as const;

const NAMES = ['sent back above', 'sent back rises', 'failed rises'] as const;

const costOf = (kinds: readonly Kind[]) => {
  const used = kinds
    .map((kind, index) => ({ kind, index }))
    .filter((each) => each.kind !== 'no usage')
    .slice(-2);
  const prices = used.flatMap((each) =>
    each.kind === 'costs 1' ? [1] : each.kind === 'costs 3' ? [3] : [],
  );

  return used.length < 2 || prices.length === 0
    ? null
    : {
        value: prices.reduce((sum, each) => sum + each, 0) / prices.length,
        baseline: null,
        through: used[1].index,
      };
};

const expectedOf = (name: keyof typeof RULES, kinds: readonly Kind[]) => {
  if (name === 'cost above') {
    return costOf(kinds);
  }

  const [counted, bad] =
    name === 'failed rises'
      ? [['sent back', 'accepted', 'undecided', 'failed'], 'failed']
      : [['sent back', 'accepted', 'failed'], 'sent back'];
  const runs = kinds
    .map((kind, index) => ({ kind, index }))
    .filter((each) => counted.includes(each.kind))
    .reverse();
  const rate = (from: number): number | null =>
    runs.length < from + 2
      ? null
      : runs.slice(from, from + 2).filter((each) => each.kind === bad).length /
        2;
  const value = rate(0);
  const baseline = name === 'sent back above' ? null : rate(2);

  return value === null || (name !== 'sent back above' && baseline === null)
    ? null
    : { value, baseline, through: runs[0]?.index };
};

interface History {
  readonly name: keyof typeof RULES;
  readonly kinds: readonly Kind[];
  // Whether all of them ended at the same moment.
  readonly tied: boolean;
}

const HISTORIES: readonly History[] = [
  ...NAMES.flatMap((name) =>
    [
      ...sequences(KINDS, 4),
      // Longer ones, to fill the baseline past runs that do not count.
      ...sequences(['sent back', 'failed', 'cancelled'] as const, 6).filter(
        (kinds) => kinds.length > 4,
      ),
    ].map((kinds) => ({ name, kinds, tied: false })),
  ),
  ...sequences(['sent back', 'accepted'] as const, 5).map((kinds): History => ({
    name: 'sent back rises',
    kinds,
    tied: true,
  })),
  ...sequences(PRICED, 4).map((kinds): History => ({
    name: 'cost above',
    kinds,
    tied: false,
  })),
];

oracleProperty({
  id: 'insights-alert-readings',
  law: {
    statement:
      'An alert reads its rate over the last runs its measure counts, and a rule that compares also over as many runs before them. It reads nothing until there are enough. Cancelled runs and runs that ended outside the station’s work never count, and a sent-back rate leaves out runs not decided yet. A cost per run is over the runs with a price. Of runs that ended at the same moment, the later id is the newer one.',
    authority:
      "station-measures.spec.ts: 'reads the last runs against as many runs before them, skipping cancelled runs', 'reads only the station’s own work, so a run that ended outside it never raises an alert', 'reads nothing until there are enough runs to compare', and 'reads accepted and sent-back rates only from runs with a resolution other than other', and 'measures the cost of a priced run'. The order of runs that ended at once is station-measures.ts's own.",
    limits: 'Three of the six measures, over two runs.',
  },
  owns: [
    'src/contexts/insights/domain/services/station-measures.ts#readingOf',
    'src/contexts/insights/domain/services/station-measures.ts#measuredNewestFirst',
    'src/contexts/insights/domain/services/station-measures.ts#ranNewestFirst',
  ],
  histories: HISTORIES,
  label: ({ name, kinds, tied }) =>
    `${name}: ${kinds.join(', ') || 'no runs'}${tied ? ', all at once' : ''}`,
  resolve: (history) => history,
  model: ({ name, kinds }) => {
    const expected = expectedOf(name, kinds);

    return expected && { ...expected, ofItsTask: true };
  },
  driver: noting(({ name, kinds, tied }, observe) => {
    const facts = factsWith(
      kinds.map((kind, index) => recordOf(kind, index, tied)),
    );
    const reading = readingOf(RULES[name], facts);

    observe(
      'reading',
      reading && {
        value: reading.value,
        baseline: reading.baseline,
        through: numberOf(Number(reading.runId.value.slice(4)), tied),
        // The run and its task have the same number.
        ofItsTask:
          reading.taskId.value.slice(5) === reading.runId.value.slice(4),
      },
    );
    // The chart ends its own run on the value the alert fired on.
    observe(
      'chart',
      reading &&
        (measureAround(
          RULES[name],
          { runId: reading.runId, value: 7 },
          facts,
        ).slice(-1)[0]?.value ??
          null),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reading',
      'the last runs that count',
      seen(observations, 'reading'),
      expected,
    ) ??
    differs(
      'chart',
      'the chart keeps the value it fired on',
      seen(observations, 'chart'),
      expected && 7,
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
      name: 'it reads something',
      law: 'the last runs that count',
      history: { enumerated: 1 },
      corrupt: saying('reading', 'something'),
    },
    {
      name: 'the chart shows something',
      law: 'the chart keeps the value it fired on',
      history: { enumerated: 1 },
      corrupt: saying('chart', 'something'),
    },
  ],
});
