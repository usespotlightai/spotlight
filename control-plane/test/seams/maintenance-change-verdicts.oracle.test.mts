// What Spotlight says of a merged config change from how often its pattern came back, at the end of its four weeks.
//
//   on 12 of 200 runs before, on 1 of 200 after   // → it helped
//   on 1 of 20 runs before, on 0 of 20 after      // → cannot tell: that may well be luck
//   on 13 of 28 runs before, on 18 of 18 after    // → it got worse
//   on 3 of 20 runs before, no run after          // → nothing tried the change
import {
  changeVerdictOf,
  type RecurrenceBasis,
  type Recurrences,
} from '@maintenance/domain/services/config-change-verdict';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- How often the pattern came back ----

const RUNS = [0, 1, 4, 11, 24, 60];

const WINDOWS: readonly Recurrences[] = RUNS.flatMap((runs) =>
  [
    ...new Set([0, 1, 2, Math.floor(runs / 2), runs - 1, runs, runs + 3]),
  ].flatMap((count) => (count < 0 ? [] : [{ count, runs }])),
);

interface History {
  readonly before: Recurrences | null;
  readonly after: Recurrences | null;
  readonly basis: RecurrenceBasis;
}

const BASES: readonly RecurrenceBasis[] = ['runs', 'recurrences'];

const HISTORIES: readonly History[] = BASES.flatMap((basis) =>
  [null, ...WINDOWS].flatMap((before) =>
    [null, ...WINDOWS].map((after) => ({ before, after, basis })),
  ),
);

interface Said {
  readonly kind: string;
  readonly confidence: string;
}

interface Expected {
  readonly said: Said;
  readonly chance: number | null;
}

// ---- The model: whole numbers only, so nothing is rounded before it is compared ----

const choose = (of: number, pick: number): bigint => {
  let ways = 1n;

  for (let each = 1; each <= pick; each += 1) {
    ways = (ways * BigInt(of - pick + each)) / BigInt(each);
  }

  return pick < 0 || pick > of ? 0n : ways;
};

interface Chance {
  readonly part: bigint;
  readonly whole: bigint;
}

// All recurrences are dealt to the runs before and after by luck alone: how likely is it that the runs after get one of these numbers of them?
const chanceOf = (
  before: Recurrences,
  after: Recurrences,
  oncePerRun: boolean,
  got: (count: number) => boolean,
): Chance => {
  const all = before.count + after.count;
  let part = 0n;
  let whole = 0n;

  for (let count = 0; count <= all; count += 1) {
    // Once per run, each of them takes another run; else each falls on any run.
    const ways = oncePerRun
      ? choose(after.runs, count) * choose(before.runs, all - count)
      : choose(all, count) *
        BigInt(after.runs) ** BigInt(count) *
        BigInt(before.runs) ** BigInt(all - count);

    whole += ways;
    part += got(count) ? ways : 0n;
  }

  return { part, whole };
};

const numberOf = ({ part, whole }: Chance): number =>
  Number((part * 10n ** 15n) / whole) / 1e15;

// Less likely than one in forty.
const rare = ({ part, whole }: Chance): boolean => part * 40n < whole;

const expectedOf = ({ before, after, basis }: History): Expected => {
  if (!before || !after) {
    return { said: { kind: 'unmeasured', confidence: 'low' }, chance: null };
  }
  if (after.runs === 0) {
    return { said: { kind: 'not-exercised', confidence: 'low' }, chance: null };
  }

  const all = before.count + after.count;

  if (before.runs === 0 || all === 0) {
    return { said: { kind: 'inconclusive', confidence: 'low' }, chance: null };
  }

  const oncePerRun =
    basis === 'runs' &&
    before.count <= before.runs &&
    after.count <= after.runs;
  const fewer = chanceOf(
    before,
    after,
    oncePerRun,
    (count) => count <= after.count,
  );
  const more = chanceOf(
    before,
    after,
    oncePerRun,
    (count) => count >= after.count,
  );

  if (rare(fewer)) {
    return {
      said: { kind: 'helped', confidence: 'medium' },
      chance: numberOf(fewer),
    };
  }
  if (rare(more)) {
    return {
      said: { kind: 'worse', confidence: 'medium' },
      chance: numberOf(more),
    };
  }

  return all >= 5 && after.count * before.runs >= before.count * after.runs
    ? {
        said: { kind: 'no-effect', confidence: 'medium' },
        chance: numberOf(more),
      }
    : {
        said: { kind: 'inconclusive', confidence: 'low' },
        chance: numberOf(fewer),
      };
};

// ---- The law ----

const CLOSE = 1e-9;

const isNear = (actual: unknown, expected: number | null): boolean =>
  typeof actual === 'number' && expected !== null
    ? Math.abs(actual - expected) < CLOSE
    : actual === expected;

const NOW = new Date('2026-12-24T10:00:00.000Z');

const wordsOf = (window: Recurrences | null): string =>
  window ? `${window.count} on ${window.runs} runs` : 'not known';

oracleProperty({
  id: 'maintenance-change-verdicts',
  law: {
    statement:
      'Four weeks after a config change merged, Spotlight compares how often its pattern came back per run before and after. It says that the change helped, or made it worse, only when luck alone would give a difference that large in that direction less than one time in forty. Otherwise it says that the change had no effect when the pattern came back at least as often as before, at least five times in all, and else that it cannot tell. It never compares counts it does not have, or a station without runs before; without a run after, nothing tried the change. It is at most of medium confidence, and names the chance it read.',
    authority:
      "changeVerdictOf: 'an exact test conditional on both counts: Fisher’s when it counts runs, the binomial test for two Poisson rates when it counts recurrences'. config-change-verdict.spec.ts: 'says it helped, at medium confidence, when the pattern came back significantly less often per run', 'falls back to Poisson rates when a window counted more than its runs', 'keeps half the error rate for itself, as the early looks spent the rest', 'says not exercised when no run at the station came after the change, whatever came before (DOP-51)' and 'is unmeasured when the pattern has no count Spotlight can read back, and never above medium'.",
    limits:
      'At most 60 runs before and 60 after: config-change-verdict.spec.ts has large numbers. A look before the four weeks are over is in the oracle maintenance-early-verdicts. Which corrections and runs are counted is in the oracle maintenance-change-counts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#changeVerdictOf',
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#tailsOf',
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#binomialAtMost',
  ],
  histories: HISTORIES,
  label: ({ before, after, basis }) =>
    `${wordsOf(before)} before, ${wordsOf(after)} after, counting ${basis}`,
  model: expectedOf,
  driver: noting(({ before, after, basis }, observe) => {
    const verdict = changeVerdictOf(before, after, NOW, basis);

    observe('said', { kind: verdict.kind, confidence: verdict.confidence });
    observe('chance', verdict.pValue);
    observe('read', [verdict.before, verdict.after, verdict.at.getTime()]);
  }),
  check: ({ before, after }, observations, expected): Verdict => {
    const chance = seen(observations, 'chance');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'said',
        'what the counts allow',
        seen(observations, 'said'),
        expected.said,
      ) ??
      differs(
        'chance',
        'the chance it names',
        isNear(chance, expected.chance) ? expected.chance : chance,
        expected.chance,
      ) ??
      differs('read', 'the counts it read', seen(observations, 'read'), [
        before,
        after,
        NOW.getTime(),
      ]) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a change without counts helped',
      law: 'what the counts allow',
      history: { enumerated: 0 },
      corrupt: saying('said', { kind: 'helped', confidence: 'medium' }),
    },
    {
      name: 'it names a chance where it compared nothing',
      law: 'the chance it names',
      history: { enumerated: 0 },
      corrupt: saying('chance', 0.01),
    },
  ],
});
