// How long Spotlight leaves a push pool alone after its provision URL answers 429, whatever its other calls answer.
//
//   429; 429 as soon as the wait is over                    // → 5 seconds, then 10
//   two calls at once: 429, 429                             // → 5 seconds, counted from the last
//   two calls at once: 429 with Retry-After 30, accepted    // → the 30 seconds still hold
//   an error                                                // → 0 seconds: it can be called again at once
import type {
  ProvisionAnswer,
  ProvisionCallsPort,
} from '@runners/application/ports/provision-calls.port';
import type { ProvisionSecretsPort } from '@runners/application/ports/provision-secrets.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { FullPools } from '@runners/application/services/full-pools';
import { Runners } from '@runners/application/services/runners.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import {
  aPushPool,
  POOL_ID,
  secretOf,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const ANSWERS = {
  accepted: 'accepted',
  'an error': 'an error',
  '429': { retryAfterMs: null },
  '429 for no time': { retryAfterMs: 0 },
  '429 for 30 seconds': { retryAfterMs: 30 * SECOND },
  '429 for a day': { retryAfterMs: 24 * 60 * MINUTE },
} as const;

type Answer = keyof typeof ANSWERS;

const EACH: readonly Answer[] = [
  'accepted',
  'an error',
  '429',
  '429 for no time',
  '429 for 30 seconds',
  '429 for a day',
];

// When Spotlight provisions again, counted from when it may call the pool. The first answer then comes just within a minute, or at a full minute.
const AGAIN = {
  'before the wait is over': -1,
  'at once': 0,
  'within a minute': MINUTE - SECOND - 1,
  'after a minute': MINUTE - SECOND,
} as const;

type Again = keyof typeof AGAIN;

const WHEN: readonly Again[] = [
  'before the wait is over',
  'at once',
  'within a minute',
  'after a minute',
];

// Runners provisioned at the same moment. The pool answers each call a second after the one before it.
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

interface Outcome {
  readonly called: boolean;
  // How long the pool is left alone, counted from the answer.
  readonly wait: number;
}

const expectedOf = (history: History): readonly Outcome[] => {
  const outcomes: Outcome[] = [];
  let now = 0;
  let free = 0;
  let last429: number | null = null;
  let inARow = 0;

  for (const { again, answers } of history) {
    const called = Math.max(now, Math.max(now, free) + AGAIN[again]);
    const isLeftAlone = called < free;
    now = called;

    for (const answer of answers) {
      now += SECOND;
      const full = ANSWERS[answer];

      if (isLeftAlone) {
        outcomes.push({ called: false, wait: Math.max(0, free - now) });
        continue;
      }

      // An error says nothing about how full the pool is.
      if (typeof full === 'object') {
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
      } else if (
        full === 'accepted' &&
        (last429 === null || last429 <= called)
      ) {
        last429 = null;
        free = now;
      }

      outcomes.push({ called: true, wait: Math.max(0, free - now) });
    }
  }

  return outcomes;
};

const START = Date.UTC(2026, 11, 20);

const dated = (ms: number): Date => new Date(START + ms);

// The first moment, from now on, at which the pool is not held.
const freeFrom = (pools: FullPools, now: number): number => {
  let held = now - 1;
  let free = now + 60 * MINUTE;

  while (free - held > 1) {
    const middle = Math.floor((held + free) / 2);

    if (pools.holds(POOL_ID.value, dated(middle))) {
      held = middle;
    } else {
      free = middle;
    }
  }

  return free;
};

const answerOf = (answer: Answer): ProvisionAnswer => {
  const full = ANSWERS[answer];

  if (full === 'accepted') {
    return { outcome: 'accepted' };
  }

  return full === 'an error'
    ? { outcome: 'http-error', detail: 'It answered 500.' }
    : { outcome: 'full', retryAfterMs: full.retryAfterMs };
};

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const fullPools = new FullPools();
  const stored = new Map<string, Runner>();
  const called = new Set<string>();
  // The answer of the pool to the call for each runner, once it comes.
  const answered = new Map<string, Promise<ProvisionAnswer>>();
  let now = 0;
  let ids = 0;

  const keep = async (runner: Runner): Promise<void> => {
    stored.set(runner.id.value, runner);
  };
  const runners = new Runners(
    partial<RunnerPoolRepository>({ findForStart: async () => aPushPool() }),
    partial<RunnerTrustRepository>({}),
    partial<RunnerHostRepository>({}),
    partial<RunnerRepository>({
      aliveIn: async () => [],
      add: keep,
      save: keep,
      find: async (id) => stored.get(id.value) ?? null,
    }),
    partial<SandboxRepository>({}),
    partial<SandboxPlacementsPort>({ idleInPool: async () => [] }),
    partial<EgressRepository>({}),
    partial<ProvisionCallsPort>({
      call: async ({ runnerId }) => {
        called.add(runnerId);
        return answered.get(runnerId) ?? { outcome: 'accepted' };
      },
    }),
    partial<ProvisionSecretsPort>({ decrypt: async () => secretOf('s') }),
    { insecureAllowed: false, platformEgress: null, platformPool: null },
    {
      issue: () => ({ token: 'one-run-token', hash: 'c'.repeat(64) }),
      hash: () => 'c'.repeat(64),
    },
    { generate: () => 'unused' },
    { inTransaction: async (work) => work() },
    partial<LoggerPort>({}),
    fullPools,
    new UnreadyImages(),
    { now: () => dated(now), sleep: async () => {} },
  );
  const outcomes: Outcome[] = [];

  for (const { again, answers } of history) {
    now = Math.max(now, freeFrom(fullPools, now) + AGAIN[again]);

    const provisioned = answers.map((answer) => {
      const runnerId = RunnerId.of(`runner_${++ids}`);
      let comes = (): void => {};
      answered.set(
        runnerId.value,
        new Promise((resolve) => {
          comes = () => {
            resolve(answerOf(answer));
          };
        }),
      );

      return {
        runnerId,
        comes,
        done: runners.provision(
          {
            poolId: POOL_ID.value,
            runnerId,
            work: { kind: 'run', id: `run_${ids}` },
            tags: {},
            labels: [],
            image: null,
            usesSecrets: false,
            needsEgress: false,
            claimBy: dated(now + 60 * MINUTE),
          },
          dated(now),
        ),
      };
    });

    for (const { runnerId, comes, done } of provisioned) {
      now += SECOND;
      comes();
      await done;
      outcomes.push({
        called: called.has(runnerId.value),
        wait: freeFrom(fullPools, now) - now,
      });
    }
  }

  return outcomes;
};

oracleProperty({
  id: 'runner-full-pools',
  law: {
    statement:
      'After its provision URL answers 429, Spotlight calls a push pool no more for its Retry-After, kept between 1 second and 10 minutes. Without one, it leaves the pool alone for 5 seconds, twice as long with each 429 in a row, up to a minute. The 429s of calls made together count as one. No other answer to a call made before that 429 makes the wait shorter. The count starts again once the pool accepts a call made since the last 429, or when a 429 comes a minute or more after the last wait ended. A call that fails changes neither the wait nor the count.',
    authority:
      "provision-hold-time.ts: 'Its Retry-After decides, kept between 1 second and 10 minutes. Without one, the wait doubles from 5 seconds with each 429 in a row, up to a minute. The 429s of calls made together count as one.' full-pools.spec.ts: 'holds longer with each 429 in a row', 'starts again from 5 seconds once the pool accepts work', 'starts again from 5 seconds when the last hold ended over a minute ago', 'counts the 429s of calls made together as one, and one of a later call as the next', 'waits out the longest Retry-After of calls made together, whichever answers last' and 'still holds a pool that accepts, after its 429, a call made before it'. runners.service.spec.ts: 'does not call a pool that answered another call 429 since it was chosen, and keeps its wait' and 'keeps the wait and the count of a full pool when a call to it fails'.",
    limits:
      'One pool with no run limit, on one instance. The call that fails is one HTTP error. A pool that declines the work, and a call that Spotlight does not make because it is not allowed or not usable, are in runners.service.spec.ts, and a pool that cannot be reached is in signed-provision-calls.spec.ts, all without the wait. A 429 that says the pool is not ready for the work holds only its image: that is in runners.service.spec.ts and unready-images.spec.ts. At most two runners provisioned at once, at most three times, but for one history of six 429s in a row. A runner is asked for while the wait lasts only at its last millisecond. A 429 that comes between the look at the wait and the call still lets that one call through: no history has it. Repositories are in memory. That a 429 with a Retry-After counts for the next wait is the literal reading of "in a row".',
  },
  owns: [
    'src/contexts/runners/application/services/runners.service.ts#Runners.provision',
    'src/contexts/runners/application/services/full-pools.ts#FullPools.noteFull',
    'src/contexts/runners/application/services/full-pools.ts#FullPools.noteAccepted',
    'src/contexts/runners/application/services/full-pools.ts#FullPools.holds',
    'src/contexts/runners/domain/value-objects/provision-hold.vo.ts#ProvisionHold.first',
    'src/contexts/runners/domain/value-objects/provision-hold.vo.ts#ProvisionHold.after',
    'src/contexts/runners/domain/value-objects/provision-hold.vo.ts#ProvisionHold.holdsAt',
    'src/contexts/runners/domain/value-objects/provision-hold.vo.ts#ProvisionHold.isOverOnceAccepted',
    'src/contexts/runners/domain/services/provision-hold-time.ts#provisionHoldMs',
  ],
  histories: HISTORIES,
  label: (history) =>
    history
      .map(({ again, answers }) => `${again}: ${answers.join(' and ')}`)
      .join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('outcomes', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcomes',
      'whether Spotlight calls the pool, and how long it then leaves it alone',
      seen(observations, 'outcomes'),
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
      law: 'whether Spotlight calls the pool, and how long it then leaves it alone',
      history: { enumerated: 0 },
      corrupt: saying('outcomes', [{ called: true, wait: 5 * SECOND }]),
    },
    {
      name: 'a call made before the 429 ends the wait once the pool accepts it',
      law: 'whether Spotlight calls the pool, and how long it then leaves it alone',
      history: { enumerated: 'at once: 429 for 30 seconds and accepted' },
      corrupt: saying('outcomes', [
        { called: true, wait: 30 * SECOND },
        { called: true, wait: 0 },
      ]),
    },
  ],
});
