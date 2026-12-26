// A change is checked once, however many ask for it, also when they ask at the same moment.
//
//   two CI jobs ask to check the same change; both write        // → one check, which both read
//   a push is checked, a later push starts another               // → the first check stops, its replay too
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  type Change,
  type CheckRequest,
  CheckedStation,
} from './replay-checks-in-memory';

const FINISH = 'every replay ends and passes';
const RAISE = 'the line raises its ceiling';

type Step =
  | { readonly asks: number }
  | { readonly writes: number }
  | typeof FINISH
  | typeof RAISE;

interface History {
  readonly requests: readonly CheckRequest[];
  readonly steps: readonly Step[];
  // Nobody hears of a new check before the last request wrote.
  readonly heardLate: boolean;
}

const CHANGES: readonly Change[] = ['A', 'B'];
const PULL_REQUESTS = [1, 2, null] as const;

const requestsAt = (at: number): readonly CheckRequest[] =>
  CHANGES.flatMap((change) =>
    PULL_REQUESTS.map((pullRequest) => ({
      change,
      pullRequest,
      key: `request-${at}`,
    })),
  );

// The first asks for change A, as the changes are alike; each later one may be the first sent again.
const requestsOf = (count: number): (readonly CheckRequest[])[] => {
  let made = requestsAt(0)
    .filter((each) => each.change === 'A' && each.pullRequest !== 2)
    .map((first): readonly CheckRequest[] => [first]);

  for (let at = 1; at < count; at += 1) {
    made = made.flatMap((before) =>
      [before[0], ...requestsAt(at)].map((each) => [...before, each]),
    );
  }

  return made;
};

// Every way in which requests that are made in this order overlap: each writes some time after it asked.
const overlapsOf = (count: number): (readonly Step[])[] => {
  const from = (asked: number, open: readonly number[]): (readonly Step[])[] =>
    asked === count && open.length === 0
      ? [[]]
      : [
          ...(asked < count
            ? from(asked + 1, [...open, asked]).map((rest) => [
                { asks: asked },
                ...rest,
              ])
            : []),
          ...open.flatMap((writes) =>
            from(
              asked,
              open.filter((each) => each !== writes),
            ).map((rest) => [{ writes }, ...rest]),
          ),
        ];

  return from(0, []);
};

// The same steps with these between them, at every place after the first request wrote or before the last asked.
const withBetween = (
  steps: readonly Step[],
  between: readonly Step[],
): (readonly Step[])[] =>
  between.length === 0
    ? [steps]
    : steps.slice(1).flatMap((_, at) => {
        const [first, ...rest] = between;

        return withBetween(steps.slice(at + 1), rest).map((after) => [
          ...steps.slice(0, at + 1),
          first,
          ...after,
        ]);
      });

const historiesOf = (
  count: number,
  most: number,
  events: readonly Step[],
  heardLate = false,
): readonly History[] =>
  requestsOf(count)
    // Of three, each is for a pull request.
    .filter(
      (requests) =>
        count < 3 || requests.every((each) => each.pullRequest !== null),
    )
    .flatMap((requests) =>
      overlapsOf(count).flatMap((overlap) =>
        sequences(events, most).flatMap((between) =>
          withBetween(overlap, between).map((steps) => ({
            requests,
            steps,
            heardLate,
          })),
        ),
      ),
    );

// Replays end only once a check may have started some.
const endsWhatRuns = ({ steps }: History): boolean =>
  steps.every(
    (step, at) =>
      step !== FINISH ||
      steps
        .slice(0, at)
        .some((each) => typeof each === 'object' && 'writes' in each),
  );

interface Checked {
  readonly change: Change;
  readonly pullRequest: number | null;
  readonly ceiling: number;
  result: 'running' | 'passed' | 'undecided';
}

interface Said {
  // What each request was answered: which check, counted as they started, and whether it started it.
  readonly answers: readonly string[];
  readonly results: readonly string[];
  // Which check of its change each one is.
  readonly attempts: readonly number[];
  readonly replays: number;
  readonly baselines: number;
  // The changed configs kept to replay.
  readonly configs: number;
}

const modelOf = ({ requests, steps, heardLate }: History): Said => {
  const checks: Checked[] = [];
  const answers: string[] = requests.map(() => 'none');
  const keys = new Map<string, number>();
  // What a request found when it asked, and the ceiling it asked under.
  const found = new Map<number, { check: number | null; ceiling: number }>();
  let ceiling = 30;

  const checkOf = (request: CheckRequest, under: number): number | null => {
    let newest: number | null = null;

    checks.forEach((each, at) => {
      const own =
        each.pullRequest === null || each.pullRequest === request.pullRequest;

      if (
        each.change === request.change &&
        each.ceiling === under &&
        (each.result === 'passed' || (each.result === 'running' && own))
      ) {
        newest = at;
      }
    });

    return newest;
  };

  const stopReplaced = (by: Checked): void => {
    for (const each of checks.slice(0, checks.indexOf(by))) {
      if (
        by.pullRequest !== null &&
        each.pullRequest === by.pullRequest &&
        each.change !== by.change &&
        each.result === 'running'
      ) {
        each.result = 'undecided';
      }
    }
  };

  for (const step of steps) {
    if (step === FINISH) {
      for (const each of checks) {
        each.result = each.result === 'running' ? 'passed' : each.result;
      }
    } else if (step === RAISE) {
      ceiling = 60;
    } else if ('asks' in step) {
      found.set(step.asks, {
        check: checkOf(requests[step.asks], ceiling),
        ceiling,
      });
    } else {
      const request = requests[step.writes];
      const asked = found.get(step.writes) ?? { check: null, ceiling };
      const again = keys.get(request.key);
      const has = asked.check ?? checkOf(request, asked.ceiling);

      if (again !== undefined) {
        answers[step.writes] = `check ${again}, as before`;
      } else if (has !== null) {
        keys.set(request.key, has);
        answers[step.writes] = `check ${has}, which it has already`;
      } else {
        keys.set(request.key, checks.length);
        answers[step.writes] = `check ${checks.length}, started`;

        const started: Checked = {
          change: request.change,
          pullRequest: request.pullRequest,
          ceiling: asked.ceiling,
          result: 'running',
        };

        checks.push(started);
        if (!heardLate) {
          stopReplaced(started);
        }
      }
    }
  }

  if (heardLate) {
    checks.forEach(stopReplaced);
  }

  return {
    answers,
    results: checks.map((each) => each.result),
    attempts: checks.map(
      (each, at) =>
        checks.slice(0, at + 1).filter((one) => one.change === each.change)
          .length,
    ),
    replays: checks.length,
    baselines: Math.min(checks.length, 1),
    configs: checks.length,
  };
};

const labelOf = ({ requests, steps, heardLate }: History): string =>
  [...steps, ...(heardLate ? ['only then are the checks heard of'] : [])]
    .map((step) => {
      if (typeof step === 'string') {
        return step;
      }
      if ('writes' in step) {
        return `${step.writes} writes`;
      }

      const { change, pullRequest, key } = requests[step.asks];

      return `${step.asks} asks for ${change} of ${pullRequest === null ? 'no pull request' : `pull request ${pullRequest}`} (${key})`;
    })
    .join('; ');

oracleProperty({
  id: 'replay-check-starts',
  law: {
    statement:
      'A change that already has a check, under the same ceiling and passed or still running for the same pull request or for none, is answered that check, also when both were asked for at the same moment; any other change starts one. A request sent again is answered as the first time. A new check of a pull request stops the running checks of its other changes. Each check is replayed once, the live config is replayed once for all of them, and only the configs of these checks are kept.',
    authority:
      "replay-checks.controller.ts: 'a change already checked against the same live config answers its check', and 'a retry with the same key and body answers the check the first attempt started, and starts nothing more'. replay-check.handlers.spec.ts: 'answers the check a change already has while it runs, passed or failed on the same set runs and threshold, even once the set was renamed', 'stops the replay of an earlier check of the same pull request once a later change of it starts a check', 'keeps an earlier check of the same pull request whose change is the same' and 'never points two checks at a baseline that will not exist: the second waits for the first one’s, and both compare against it'. That a running check is shared only by its own pull request, or by all when it names none, is the code’s own, at mayBeSharedWith.",
    limits:
      'One station with one task, two changes, two pull requests and, when only two ask, requests by none. Requests take turns to write, as the lock of the replay set makes them, and everyone hears of a new check before the next writes or, with two requests, only after both wrote. A request that found a check when it asked answers that one, even if a later push stopped it before the request wrote. The set and its prices stay as they are: a threshold is sized before a request waits for the lock, so if they change in between, two requests can still start a check each. No check fails, no person stops one, and no search has replays to reuse. A request that is refused, or fails after it kept its config, is in no history.',
  },
  owns: [
    'src/contexts/replays/application/commands/handlers/start-replay-check.handler.ts#StartReplayCheckHandler.execute',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.started',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.reusableFor',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.nextAttemptAfter',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.supersedes',
  ],
  histories: [
    ...historiesOf(2, 2, [FINISH, RAISE]),
    ...historiesOf(2, 0, [], true),
    ...historiesOf(3, 0, []),
    ...historiesOf(3, 1, [FINISH]).filter(({ steps }) => steps.length > 6),
  ].filter(endsWhatRuns),
  label: labelOf,
  model: modelOf,
  driver: noting(async ({ requests, steps, heardLate }: History, observe) => {
    const station = new CheckedStation(true, 1);
    const answers = requests.map(() => 'none');
    const started = () => [...station.checks.stored.values()];

    for (const step of steps) {
      station.minutePasses();

      if (step === FINISH) {
        station.finishes();
      } else if (step === RAISE) {
        station.writes(60);
      } else if ('asks' in step) {
        await station.asks(step.asks, requests[step.asks]);
      } else {
        const answer = await station.writesDown(step.writes);

        if (answer.outcome !== 'created' && answer.outcome !== 'reused') {
          throw new Error(answer.outcome);
        }

        const at = started().findIndex((each) => each.id.value === answer.id);

        answers[step.writes] =
          answer.outcome === 'reused'
            ? `check ${at}, which it has already`
            : answer.replayed
              ? `check ${at}, as before`
              : `check ${at}, started`;

        if (!heardLate) {
          await station.hears();
        }
      }
    }
    await station.hears();

    const results: string[] = [];

    for (const check of started()) {
      results.push(await station.resultOf(check));
    }

    const replays = [...station.memory.replays.values()];

    observe('said', {
      answers,
      results,
      attempts: started().map((each) => each.attempt),
      replays: replays.filter((each) => !each.baseline).length,
      baselines: replays.filter((each) => each.baseline).length,
      configs: [...station.memory.candidates.values()].filter(
        (each) => each.kind === 'planned',
      ).length,
    } satisfies Said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'each change is checked once',
      seen(observations, 'said'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a request fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is checked',
      law: 'each change is checked once',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});
