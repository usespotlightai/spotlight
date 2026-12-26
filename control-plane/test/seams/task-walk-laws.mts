// What the oracles of a task's walks share: the walks themselves, and judging every step by laws.
import {
  differs,
  type GeneratedHistories,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import {
  STATION_KEYS,
  type StationName,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';
import {
  type Actor,
  type Ending,
  type Person,
  type Repo,
  type Step,
  stepsOf,
  type Visit,
  visitsOf,
  type Walk,
  type Which,
} from './task-walks';

const person = fc.constantFrom<Person>('leon', 'maya');
const anyone = fc.constantFrom<Person>('leon', 'maya', 'ola');
const actor = fc.oneof(
  { weight: 1, arbitrary: person },
  { weight: 1, arbitrary: fc.constant<Actor>('holder') },
);
const repo = fc.constantFrom<Repo>('api', 'docs');
const pick = fc.nat({ max: 5 });
const rarely = fc.oneof(
  { weight: 4, arbitrary: fc.constant(false) },
  { weight: 1, arbitrary: fc.constant(true) },
);

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 1, arbitrary: fc.constant({ kind: 'dispatch' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'stray-assign' as const }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('assign' as const),
      to: fc.option(person, { nil: null }),
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('run-ends' as const),
      stale: rarely,
      ending: fc.constantFrom<Ending>('done', 'review', 'failed', 'pass'),
      pick,
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('turn-kept' as const),
      stale: rarely,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('ask-approval' as const),
      of: fc.option(person, { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('ask-connection' as const),
      of: person,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('connected' as const),
      by: person,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('answer' as const),
      by: anyone,
      approve: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('resolve' as const), by: anyone }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('message' as const), by: person }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('resume' as const),
      by: actor,
      next: fc.constantFrom<HoldEnd>('continue', 'move-on', 'finish'),
      pick,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('move' as const),
      by: actor,
      to: fc.oneof(
        {
          weight: 16,
          arbitrary: fc.constantFrom<StationName>(
            ...STATION_KEYS.filter((key) => key !== 'completed'),
          ),
        },
        { weight: 1, arbitrary: fc.constant<StationName>('completed') },
      ),
      stale: rarely,
    }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      kind: fc.constant('happening' as const),
      which: fc.oneof(
        {
          weight: 6,
          arbitrary: fc.constantFrom<Which>(
            'changes-requested',
            'commented',
            'checks-failed',
          ),
        },
        { weight: 1, arbitrary: fc.constant<Which>('merged') },
      ),
      anchored: fc.boolean(),
      closes: fc.option(repo, { nil: null }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant('pr-opened' as const), repo }),
  },
  {
    weight: 2,
    arbitrary: fc.record(
      {
        kind: fc.constant('pr-closed' as const),
        repo,
        merged: fc.boolean(),
        sameSecond: fc.constant(true as const),
      },
      { requiredKeys: ['kind', 'repo', 'merged'] },
    ),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('pr-reopened' as const), repo }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'hook-failed' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'run-dropped' as const }) },
);

const start: fc.Arbitrary<StationName> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<StationName>('backlog') },
  {
    weight: 3,
    arbitrary: fc.constantFrom<StationName>(
      'triage',
      'spec',
      'implementation',
      'code-review',
    ),
  },
);

const MOST_STEPS = 50;

const walk: fc.Arbitrary<Walk> = fc.record({
  start,
  steps: fc.array(step, { maxLength: MOST_STEPS, size: 'max' }),
  deleted: fc.boolean(),
});

type Observations = Parameters<typeof seen>[0];

// A law of one step: what the task shows after it, given what it showed before.
interface Law {
  readonly law: string;
  readonly holds: (visit: Visit) => boolean;
  // A step of a constructed walk, and what it would show if the law were broken there.
  readonly broken: {
    readonly walk: string;
    readonly step: number;
    readonly shows: (visit: Visit) => Visit;
  };
}

interface Constructed {
  readonly name: string;
  readonly start: StationName;
  readonly steps: readonly Step[];
  readonly deleted?: boolean;
}

interface Laws {
  // What the walks have to come to, for the laws to say something.
  readonly states: Readonly<Record<string, (visit: Visit) => boolean>>;
  readonly walks: readonly (Constructed & { readonly enters: string })[];
  readonly laws: readonly Law[];
}

interface Judged {
  readonly histories: GeneratedHistories<Walk>;
  readonly resolve: (walk: Walk) => Walk;
  readonly model: (walk: Walk) => readonly Step['kind'][];
  readonly driver: (
    walk: Walk,
    observe: (checkpoint: string, value: unknown) => void,
  ) => Promise<void>;
  readonly check: (
    walk: Walk,
    observations: Observations,
    expected: readonly Step['kind'][],
  ) => Verdict;
  readonly calibrations: {
    readonly name: string;
    readonly law: string;
    readonly history: { readonly constructed: string };
    readonly corrupt: (trace: Observations) => Observations;
  }[];
}

const isVisits = (value: unknown): value is readonly Visit[] =>
  Array.isArray(value);

const visitsOrNone = (value: unknown): readonly Visit[] =>
  isVisits(value) ? value : [];

const visitsIn = (observations: Observations): readonly Visit[] =>
  visitsOrNone(seen(observations, 'visits'));

export const judgedBy = ({ states, walks, laws }: Laws): Judged => ({
  histories: {
    arbitrary: walk,
    states: Object.keys(states),
    runs: 1_500,
    fixedSeeds: [20261224],
    constructed: walks.map(({ name, enters, start: from, steps, deleted }) => ({
      name,
      enters: [enters],
      // The drawn steps come after its own.
      build: (drawn: Walk) => ({
        start: from,
        steps: [
          ...steps,
          ...(deleted ? [] : drawn.steps.slice(0, MOST_STEPS - steps.length)),
        ],
        deleted: deleted ?? drawn.deleted,
      }),
    })),
  },
  resolve: (each) => each,
  model: (each) => stepsOf(each).map((step) => step.kind),
  driver: noting(async (each, observe) => {
    const visits = await visitsOf(each);

    for (const [state, enters] of Object.entries(states)) {
      if (visits.some(enters)) {
        observe('reach', state);
      }
    }

    observe('visits', visits);
  }),
  check: (_walk, observations, expected) => {
    const visits = visitsIn(observations);

    for (const verdict of [
      differs('error', 'no errors', seen(observations, 'error'), null),
      differs(
        'visits',
        'every step is seen',
        visits.map((visit) => visit.step.kind),
        expected,
      ),
      ...visits.flatMap((visit, index) =>
        laws.flatMap(({ law, holds }) =>
          holds(visit)
            ? []
            : [differs(`step ${index + 1}`, law, visit, 'as the law says')],
        ),
      ),
    ]) {
      if (verdict) {
        return verdict;
      }
    }

    return pass;
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { constructed: walks[0]?.name ?? '' },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is seen',
      law: 'every step is seen',
      history: { constructed: walks[0]?.name ?? '' },
      corrupt: saying('visits', []),
    },
    ...laws.map(({ law, broken }) => ({
      name: `not so: ${law}`,
      law,
      history: { constructed: broken.walk },
      corrupt: (trace: Observations) =>
        saying(
          'visits',
          visitsIn(trace).map((visit, index) =>
            index + 1 === broken.step ? broken.shows(visit) : visit,
          ),
        )(trace),
    })),
  ],
});

export const showing = (
  visit: Visit,
  after: Partial<Visit['after']>,
): Visit => ({ ...visit, after: { ...visit.after, ...after } });
