// A change is checked once, however many ask for it, also when they ask at the same moment, and the newest push of a pull request always has a check that runs or decided.
//
//   two CI jobs ask to check the same change; both write        // → one check, which both read
//   a push is checked, a later push starts another               // → the first check stops, its replay too
//   A passes, B is checked, A is pushed again                    // → the check of A answers, that of B stops
//   A is checked, B replaces it, A is pushed again               // → A is checked anew, also under its old key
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
  // Each step is taken by a server whose clock is behind that of the step before.
  readonly clocksDiffer: boolean;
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

// The first asks for change A, as the changes are alike; each later one may be an earlier one sent again.
const requestsOf = (count: number): (readonly CheckRequest[])[] => {
  let made = requestsAt(0)
    .filter((each) => each.change === 'A' && each.pullRequest !== 2)
    .map((first): readonly CheckRequest[] => [first]);

  for (let at = 1; at < count; at += 1) {
    made = made.flatMap((before) =>
      [...new Set(before), ...requestsAt(at)].map((each) => [...before, each]),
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

// Each request writes before the next asks.
const inTurn = (count: number): (readonly Step[])[] => [
  Array.from({ length: count }, (_, at) => [
    { asks: at },
    { writes: at },
  ]).flat(),
];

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
  {
    heardLate = false,
    clocksDiffer = false,
    overlaps = overlapsOf(count),
  } = {},
): readonly History[] =>
  requestsOf(count)
    // Of three, each is for a pull request; of four, for the same one.
    .filter(
      (requests) =>
        count < 3 ||
        requests.every(
          (each) =>
            each.pullRequest === 1 || (count < 4 && each.pullRequest === 2),
        ),
    )
    .flatMap((requests) =>
      overlaps.flatMap((overlap) =>
        sequences(events, most).flatMap((between) =>
          withBetween(overlap, between).map((steps) => ({
            requests,
            steps,
            heardLate,
            clocksDiffer,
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
  const found = new Map<
    number,
    { readonly check: number | null; readonly ceiling: number }
  >();
  let ceiling = 30;

  const isOfOtherChange = (each: Checked, change: Change, of: number | null) =>
    of !== null && each.pullRequest === of && each.change !== change;

  // Stopped for a later push, or about to be: a check of that push exists.
  const isReplaced = (at: number): boolean => {
    const { result, change, pullRequest } = checks[at];

    return (
      result === 'undecided' ||
      (result === 'running' &&
        checks
          .slice(at + 1)
          .some((each) => isOfOtherChange(each, change, pullRequest)))
    );
  };

  const checkOf = (request: CheckRequest, under: number): number | null => {
    let newest: number | null = null;

    checks.forEach((each, at) => {
      const own =
        each.pullRequest === null || each.pullRequest === request.pullRequest;

      if (
        each.change === request.change &&
        each.ceiling === under &&
        !isReplaced(at) &&
        (each.result === 'passed' || own)
      ) {
        newest = at;
      }
    });

    return newest;
  };

  const running = (
    change: Change,
    pullRequest: number | null,
    among: readonly Checked[] = checks,
  ): readonly Checked[] =>
    among.filter(
      (each) =>
        each.result === 'running' && isOfOtherChange(each, change, pullRequest),
    );

  const stop = (stopped: readonly Checked[]): void => {
    for (const each of stopped) {
      each.result = 'undecided';
    }
  };

  const heard = (at: number): void =>
    stop(
      running(checks[at].change, checks[at].pullRequest, checks.slice(0, at)),
    );

  const answer = (writes: number, at: number, how: string): void => {
    const { key, change, pullRequest } = requests[writes];

    keys.set(key, at);
    answers[writes] = `check ${at}, ${how}`;
    stop(running(change, pullRequest));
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
      const { writes } = step;
      const request = requests[writes];
      const before = keys.get(request.key);

      if (before !== undefined && !isReplaced(before)) {
        answer(writes, before, 'as before');
        continue;
      }

      let asked = found.get(writes) ?? { check: null, ceiling };
      const has = asked.check ?? checkOf(request, asked.ceiling);

      // What it found is no answer any more, or stops others: it asks again, under the ceiling of now.
      if (
        before !== undefined ||
        (has !== null &&
          (isReplaced(has) ||
            (asked.check === null &&
              running(request.change, request.pullRequest).length > 0)))
      ) {
        asked = { check: checkOf(request, ceiling), ceiling };
      }

      const already = asked.check ?? checkOf(request, asked.ceiling);

      if (already !== null) {
        answer(writes, already, 'which it has already');
        continue;
      }

      keys.set(request.key, checks.length);
      answers[writes] = `check ${checks.length}, started`;
      checks.push({
        change: request.change,
        pullRequest: request.pullRequest,
        ceiling: asked.ceiling,
        result: 'running',
      });
      if (!heardLate) {
        heard(checks.length - 1);
      }
    }
  }

  if (heardLate) {
    checks.forEach((_, at) => heard(at));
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

const labelOf = ({
  requests,
  steps,
  heardLate,
  clocksDiffer,
}: History): string =>
  [
    ...steps,
    ...(heardLate ? ['only then are the checks heard of'] : []),
    ...(clocksDiffer ? ['each clock is behind the one before'] : []),
  ]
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
      'A change that already has a check, under the same ceiling and passed or still running for the same pull request or for none, is answered that check, also when both were asked for at the same moment; any other change starts one. A running check that a later push of its pull request replaced, or is about to, answers no more: the change is checked anew, once, also for a request with the key of the replaced check. A request sent again is otherwise answered as the first time. A push of a pull request stops the running checks of its other changes, whether its own check is new or answers again, so the check that the newest push was answered always runs on or has passed. Each check is replayed once, the live config is replayed once for all of them, and only the configs of these checks are kept.',
    authority:
      "The owner decided on 26 December 2026 that the answer to a push that comes back stops the checks of the pushes in between, and that a replaced check answers no more. replay-checks.controller.ts: 'a change already checked against the same live config answers its check', and 'a retry with the same key and body answers the check the first attempt started, and starts nothing more'. replay-check.handlers.spec.ts: 'answers the check a change already has while it runs, passed or failed on the same set runs and threshold, even once the set was renamed', 'stops the replay of an earlier check of the same pull request once a later change of it starts a check', 'stops the check of the push in between when a check that passed answers again, asked with %s', 'starts a check of its own while the first runs, once a later push has one that will stop the first', 'is checked anew under the key of a check that was replaced, and answers that one from then on' and 'never points two checks at a baseline that will not exist: the second waits for the first one’s, and both compare against it'. That a running check is shared only by its own pull request, or by all when it names none, is the code’s own, at mayBeSharedWith.",
    limits:
      'One station with one task, two changes, two pull requests and, when only two ask, requests by none; four requests are all for one pull request, and come one after the other. Requests take turns to write, as the lock of the replay set makes them, so the order in which they write is the order of the pushes: a late retry of an older push counts as the newest one. Everyone hears of a new check before the next writes, or only after all wrote. The set and its prices stay as they are: a threshold is sized before a request waits for the lock, so if they change in between, two requests can still start a check each. No check fails, no person stops one, no baseline runs on alone, and no search has replays to reuse. A request that is refused, or fails after it kept its config, is in no history.',
  },
  owns: [
    'src/contexts/replays/application/commands/handlers/start-replay-check.handler.ts#StartReplayCheckHandler.execute',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.started',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.answersAgain',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.stopsOthers',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.wasReplaced',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.reusableFor',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.nextAttemptAfter',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.startsAfter',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.supersedes',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.takesPlaceOf',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.wasReplacedAmong',
  ],
  histories: [
    ...historiesOf(2, 2, [FINISH, RAISE]),
    ...historiesOf(2, 0, [], { heardLate: true }),
    ...historiesOf(3, 1, [FINISH]),
    ...historiesOf(3, 0, [], { heardLate: true }),
    ...historiesOf(3, 1, [FINISH], {
      clocksDiffer: true,
      overlaps: inTurn(3),
    }),
    ...historiesOf(3, 0, [], {
      heardLate: true,
      clocksDiffer: true,
      overlaps: inTurn(3),
    }),
    ...historiesOf(4, 1, [FINISH], { overlaps: inTurn(4) }),
    ...historiesOf(4, 0, [], { heardLate: true, overlaps: inTurn(4) }),
  ].filter(endsWhatRuns),
  label: labelOf,
  model: modelOf,
  driver: noting(async (history: History, observe) => {
    const { requests, steps, heardLate, clocksDiffer } = history;
    const station = new CheckedStation(true, 1);
    const answers = requests.map(() => 'none');
    let newest = 0;
    const started = () => [...station.checks.stored.values()];

    for (const step of steps) {
      if (clocksDiffer) {
        station.clockFallsBack();
      } else {
        station.minutePasses();
      }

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

        newest = at;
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

    // The last to write is the newest push of its pull request.
    observe('newest', results[newest]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'newest',
      'the newest push has a check that runs or passed',
      seen(observations, 'newest') === 'undecided',
      false,
    ) ??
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
      name: 'the check of the newest push was stopped',
      law: 'the newest push has a check that runs or passed',
      history: { enumerated: 0 },
      corrupt: saying('newest', 'undecided'),
    },
    {
      name: 'nothing is checked',
      law: 'each change is checked once',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});
