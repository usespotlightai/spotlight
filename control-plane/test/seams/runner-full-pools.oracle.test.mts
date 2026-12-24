// How long Spotlight leaves a push pool alone after its provision URL answers 429, whatever its other calls answer.
//
//   429; 429 as soon as the wait is over                    // → 5 seconds, then 10
//   two calls at once: 429, 429                             // → 5 seconds, counted from the last
//   two calls at once: 429 with Retry-After 30, accepted    // → the 30 seconds still hold
import { FullPools } from '@runners/application/services/full-pools';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const ANSWERS = {
  accepted: null,
  '429': { retryAfterMs: null },
  '429 for no time': { retryAfterMs: 0 },
  '429 for 30 seconds': { retryAfterMs: 30 * SECOND },
  '429 for a day': { retryAfterMs: 24 * 60 * MINUTE },
} as const;

type Answer = keyof typeof ANSWERS;

const EACH: readonly Answer[] = [
  'accepted',
  '429',
  '429 for no time',
  '429 for 30 seconds',
  '429 for a day',
];

// When Spotlight calls again, counted from when it may. The first answer then comes just within a minute, or at a full minute.
const AGAIN = {
  'at once': 0,
  'within a minute': MINUTE - SECOND - 1,
  'after a minute': MINUTE - SECOND,
} as const;

type Again = keyof typeof AGAIN;

const WHEN: readonly Again[] = ['at once', 'within a minute', 'after a minute'];

// Calls made at the same moment. Each answers a second after the one before it.
interface Turn {
  readonly again: Again;
  readonly answers: readonly Answer[];
}

type History = readonly Turn[];

const ONE: readonly (readonly Answer[])[] = EACH.map((each) => [each]);

const TWO = EACH.flatMap((first) =>
  EACH.map((second): readonly Answer[] => [first, second]),
);

const turnsOf = (answers: readonly (readonly Answer[])[]): readonly Turn[] =>
  WHEN.flatMap((again) => answers.map((each) => ({ again, answers: each })));

const first = (answers: readonly Answer[]): Turn => ({
  again: 'at once',
  answers,
});

const HISTORIES: readonly History[] = [
  ...[...ONE, ...TWO].flatMap((answers) => [
    [first(answers)],
    ...turnsOf([...ONE, ...TWO]).map((turn) => [first(answers), turn]),
  ]),
  ...ONE.flatMap((answers) =>
    turnsOf(ONE).flatMap((second) =>
      turnsOf(ONE).map((third) => [first(answers), second, third]),
    ),
  ),
  // Enough in a row to reach the longest wait.
  Array.from({ length: 6 }, () => first(['429'])),
];

// How long the pool is left alone, counted from each answer.
const expectedOf = (history: History): readonly number[] => {
  const waits: number[] = [];
  let now = 0;
  let free = 0;
  let last429: number | null = null;
  let inARow = 0;

  for (const { again, answers } of history) {
    const called = Math.max(now, free) + AGAIN[again];
    now = called;

    for (const answer of answers) {
      now += SECOND;
      const full = ANSWERS[answer];

      if (full !== null) {
        const isCounted = last429 !== null && called < last429;
        const isNext = last429 !== null && now < free + MINUTE;

        if (!isCounted) {
          inARow = isNext ? inARow + 1 : 1;
        }
        last429 = now;
        const guess = [5, 10, 20, 40][inARow - 1] ?? 60;
        const wait =
          full.retryAfterMs === null
            ? guess * SECOND
            : Math.min(Math.max(full.retryAfterMs, SECOND), 10 * MINUTE);
        free = Math.max(free, now + wait);
      } else if (last429 === null || last429 <= called) {
        last429 = null;
        free = now;
      }

      waits.push(Math.max(0, free - now));
    }
  }

  return waits;
};

const START = Date.UTC(2026, 11, 20);

const dated = (ms: number): Date => new Date(START + ms);

// The first moment, from now on, at which the pool is not held.
const freeFrom = (pools: FullPools, now: number): number => {
  let held = now - 1;
  let free = now + 60 * MINUTE;

  while (free - held > 1) {
    const middle = Math.floor((held + free) / 2);

    if (pools.holds('pool_1', dated(middle))) {
      held = middle;
    } else {
      free = middle;
    }
  }

  return free;
};

const walked = (history: History): readonly number[] => {
  const pools = new FullPools();
  const waits: number[] = [];
  let now = 0;

  for (const { again, answers } of history) {
    const called = freeFrom(pools, now) + AGAIN[again];
    now = called;

    for (const answer of answers) {
      now += SECOND;
      const full = ANSWERS[answer];

      if (full === null) {
        pools.noteAccepted('pool_1', dated(called));
      } else {
        pools.noteFull('pool_1', {
          calledAt: dated(called),
          answeredAt: dated(now),
          retryAfterMs: full.retryAfterMs,
        });
      }

      waits.push(freeFrom(pools, now) - now);
    }
  }

  return waits;
};

oracleProperty({
  id: 'runner-full-pools',
  law: {
    statement:
      'After its provision URL answers 429, a push pool is left alone for its Retry-After, kept between 1 second and 10 minutes. Without one, it is left alone for 5 seconds, twice as long with each 429 in a row, up to a minute. The 429s of calls made together count as one. No other answer to a call made before that 429 makes the wait shorter. The count starts again once the pool accepts a call made since the last 429, or when a 429 comes a minute or more after the last wait ended.',
    authority:
      "full-pool-wait.ts: 'Its Retry-After decides, kept between 1 second and 10 minutes. Without one, the wait doubles from 5 seconds with each 429 in a row, up to a minute. The 429s of calls made together count as one.' full-pools.spec.ts: 'holds longer with each 429 in a row', 'starts again from 5 seconds once the pool accepts work', 'starts again from 5 seconds when the last hold ended over a minute ago', 'counts the 429s of calls made together as one, and one of a later call as the next', 'waits out the longest Retry-After of calls made together, whichever answers last' and 'still holds a pool that accepts, after its 429, a call made before it'.",
    limits:
      'One pool, on one instance. At most two calls at once. That a 429 with a Retry-After counts for the next wait is the literal reading of "in a row".',
  },
  owns: [
    'src/contexts/runners/application/services/full-pools.ts#FullPools.noteFull',
    'src/contexts/runners/application/services/full-pools.ts#FullPools.noteAccepted',
    'src/contexts/runners/application/services/full-pools.ts#FullPools.holds',
    'src/contexts/runners/domain/services/full-pool-wait.ts#fullPoolWaitMs',
  ],
  histories: HISTORIES,
  label: (history) =>
    history
      .map(({ again, answers }) => `${again}: ${answers.join(' and ')}`)
      .join('; '),
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('waits', walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'waits',
      'how long the pool is left alone after each answer',
      seen(observations, 'waits'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the pool is held although it accepted the work',
      law: 'how long the pool is left alone after each answer',
      history: { enumerated: 0 },
      corrupt: saying('waits', [5 * SECOND]),
    },
  ],
});
