// A change is checked once, however many ask for it, also when they ask at the same moment, and the newest push of a pull request always has a check that runs or decided.
//
//   two CI jobs ask to check the same change; both write        // → one check, which both read
//   a push is checked, a later push starts another               // → the first check stops, its replay too
//   A passes, B is checked, A is pushed again                    // → the check of A answers, that of B stops
//   A is checked, B replaces it, A is pushed again               // → A is checked anew, also under its old key
//   A passes, B is checked, the old CI job of A runs again       // → the check of A answers, that of B runs on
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
  // GitHub does not say which commit is at the head of a pull request.
  readonly headsUnknown: boolean;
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

// The same, and at least one of the later ones is an old CI job: it asks for a commit of a pull request that a later push may have replaced.
const withOldJobs = (count: number): (readonly CheckRequest[])[] =>
  requestsOf(count)
    .flatMap((requests) =>
      requests.reduce<(readonly CheckRequest[])[]>(
        (made, each, at) =>
          made.flatMap((before) => [
            [...before, each],
            ...(at > 0 && each.pullRequest !== null
              ? [[...before, { ...each, isOldJob: true }]]
              : []),
          ]),
        [[]],
      ),
    )
    .filter(
      (requests) =>
        requests.some((each) => each.isOldJob) &&
        requests.every(
          (each, at) =>
            !each.isOldJob ||
            requests
              .slice(0, at)
              .some(
                (one) => !one.isOldJob && one.pullRequest === each.pullRequest,
              ),
        ),
    );

// Whose check of its commit was asked for before.
const isAskedAgain = (
  requests: readonly CheckRequest[],
  { key }: CheckRequest,
  at: number,
): boolean => requests.slice(0, at).some((each) => each.key === key);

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
    headsUnknown = false,
    made = requestsOf(count),
    overlaps = overlapsOf(count),
  } = {},
): readonly History[] =>
  made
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
            headsUnknown,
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
  // How often it answered the newest push again while it ran.
  answered: number;
}

interface Said {
  // The pull request that each check is of, if it does not stand beside the others.
  readonly pullRequests: readonly (number | null)[];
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

type Standing = 'newest' | 'older' | 'unknown';

// What a request read before it writes.
interface Look {
  readonly standing: Standing;
  // How many checks its key had; and how many its pull request, with how often they answered again.
  readonly keyed: number;
  readonly known: number;
  readonly ceiling: number;
  // The check that its key answers, or that its change has.
  readonly before: number | null;
  readonly has: number | null;
  // A new check would stop another, as it looked.
  readonly stops: boolean;
}

const modelOf = ({
  requests,
  steps,
  heardLate,
  headsUnknown,
}: History): Said => {
  const checks: Checked[] = [];
  const answers: string[] = requests.map(() => 'none');
  // The checks each key was answered, the newest last.
  const keys = new Map<string, readonly number[]>();
  // The commit at the head of each pull request, by the key of its request.
  const heads = new Map<number, string>();
  const looks = new Map<number, Look>();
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

  // To an old CI job, a check that is about to stop is still the answer.
  const checkOf = (
    request: CheckRequest,
    under: number,
    standing: Standing,
  ): number | null => {
    let newest: number | null = null;

    checks.forEach((each, at) => {
      const own =
        each.pullRequest === null || each.pullRequest === request.pullRequest;

      if (
        each.change === request.change &&
        each.ceiling === under &&
        each.result !== 'undecided' &&
        (standing === 'older' || !isReplaced(at)) &&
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

  const checksOf = (pullRequest: number | null): number =>
    pullRequest === null
      ? 0
      : checks
          .filter((each) => each.pullRequest === pullRequest)
          .reduce((sum, each) => sum + 1 + each.answered, 0);

  const keyedTo = ({ key }: CheckRequest): readonly number[] =>
    keys.get(key) ?? [];

  const lookOf = (request: CheckRequest): Look => {
    const { change, pullRequest, key } = request;
    const known = checksOf(pullRequest);
    const isFirst = pullRequest === null || known === 0;
    const atHead = pullRequest !== null && heads.get(pullRequest) === key;
    const others: Standing = headsUnknown ? 'unknown' : 'older';
    const standing: Standing =
      isFirst || (atHead && !headsUnknown) ? 'newest' : others;
    const [last = null] = keyedTo(request).slice(-1);

    return {
      standing,
      keyed: keyedTo(request).length,
      known,
      ceiling,
      before:
        last !== null && (standing === 'older' || !isReplaced(last))
          ? last
          : null,
      has: checkOf(request, ceiling, standing),
      stops: running(change, pullRequest).length > 0,
    };
  };

  // Whether the request is answered now; else it looks again.
  const writes = (at: number, look: Look): boolean => {
    const request = requests[at];
    const { change, pullRequest, key } = request;
    const { standing } = look;
    const mayStop = standing === 'newest';
    const isOutdated = mayStop && checksOf(pullRequest) > look.known;

    const answer = (check: number, how: string): boolean => {
      if (mayStop && (isOutdated || isReplaced(check))) {
        return false;
      }
      if (mayStop) {
        if (
          checks[check].result === 'running' &&
          checks[check].pullRequest === pullRequest
        ) {
          checks[check].answered += 1;
        }
        stop(running(change, pullRequest));
      }

      const beside =
        standing === 'older' ||
        (standing === 'unknown' &&
          pullRequest !== null &&
          checks[check].pullRequest === null);

      answers[at] =
        `check ${check}, ${how}${beside ? `, beside the newest as it is ${standing}` : ''}`;

      return true;
    };
    const starts = (check: number): void => {
      keys.set(key, [...keyedTo(request), check]);
    };

    if (look.before !== null) {
      return answer(look.before, 'as before');
    }

    // The same request, sent twice at once, wrote first.
    if (keyedTo(request).length > look.keyed) {
      return answer(keyedTo(request).slice(-1)[0], 'as before');
    }

    const stops = running(change, pullRequest).length > 0;

    if (look.has === null) {
      const isAgain = look.keyed > 0;

      if (
        isOutdated ||
        (standing === 'unknown' && isAgain && stops !== look.stops)
      ) {
        return false;
      }
    }

    const has = look.has ?? checkOf(request, look.ceiling, standing);

    if (has !== null) {
      if (look.has === null && mayStop && stops) {
        return false;
      }
      if (!answer(has, 'which it has already')) {
        return false;
      }
      starts(has);

      return true;
    }

    const isBeside =
      standing === 'older' ||
      (standing === 'unknown' && look.keyed > 0 && stops);

    checks.push({
      change,
      pullRequest: isBeside ? null : pullRequest,
      ceiling: look.ceiling,
      result: 'running',
      answered: 0,
    });
    starts(checks.length - 1);
    answers[at] =
      `check ${checks.length - 1}, started${isBeside ? `, beside the newest as it is ${standing}` : ''}`;
    if (!heardLate) {
      heard(checks.length - 1);
    }

    return true;
  };

  for (const step of steps) {
    if (step === FINISH) {
      for (const each of checks) {
        each.result = each.result === 'running' ? 'passed' : each.result;
      }
    } else if (step === RAISE) {
      ceiling = 60;
    } else if ('asks' in step) {
      const request = requests[step.asks];

      if (!request.isOldJob && request.pullRequest !== null) {
        heads.set(request.pullRequest, request.key);
      }
      looks.set(step.asks, lookOf(request));
    } else {
      let look = looks.get(step.writes) ?? lookOf(requests[step.writes]);

      while (!writes(step.writes, look)) {
        look = lookOf(requests[step.writes]);
      }
    }
  }

  if (heardLate) {
    checks.forEach((_, at) => heard(at));
  }

  return {
    answers,
    pullRequests: checks.map((each) => each.pullRequest),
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
  headsUnknown,
}: History): string =>
  [
    ...steps,
    ...(heardLate ? ['only then are the checks heard of'] : []),
    ...(clocksDiffer ? ['each clock is behind the one before'] : []),
    ...(headsUnknown ? ['GitHub never says what is at the head'] : []),
  ]
    .map((step) => {
      if (typeof step === 'string') {
        return step;
      }
      if ('writes' in step) {
        return `${step.writes} writes`;
      }

      const { change, pullRequest, key, isOldJob } = requests[step.asks];

      return `${step.asks}${isOldJob ? ', an old CI job,' : ''} asks for ${change} of ${pullRequest === null ? 'no pull request' : `pull request ${pullRequest}`} (${key})`;
    })
    .join('; ');

oracleProperty({
  id: 'replay-check-starts',
  law: {
    statement:
      'A change that already has a check, under the same ceiling and passed or still running for the same pull request or for none, is answered that check, also when both were asked for at the same moment; any other change starts one. A running check that a later push of its pull request replaced, or is about to, answers no more: the change is checked anew, once, also for a request with the key of the replaced check. A request sent again is otherwise answered as the first time. The newest push of a pull request, which is the one at its head, stops the running checks of its other changes, whether its own check is new or answers again, so the check that the newest push was answered always runs on or has passed. An old CI job, whose commit is not at the head, stops no check: it is answered the check that its key has, also one that was replaced, or that its change has, and a check it starts stands beside the others, stops none, is stopped by none, and says so. Where the head cannot be known, a request whose check was replaced is checked anew beside those that run, and an answer stops none. Each check is replayed once, the live config is replayed once for all of them, and only the configs of these checks are kept.',
    authority:
      "The owner decided on 26 December 2026 that the answer to a push that comes back stops the checks of the pushes in between, and that a replaced check answers no more; an old CI job that runs again is no such push. replay-checks.controller.ts: 'a change already checked against the same live config answers its check', and 'a retry with the same key and body answers the check the first attempt started, and starts nothing more'. replay-check.handlers.spec.ts: 'answers the check a change already has while it runs, passed or failed on the same set runs and threshold, even once the set was renamed', 'stops the replay of an earlier check of the same pull request once a later change of it starts a check', 'stops the check of the push in between when a check that passed answers again, asked with %s', 'starts a check of its own while the first runs, once a later push has one that will stop the first', 'is checked anew under the key of a check that was replaced, and answers that one from then on', 'answers the check that the newest push replaced, and starts nothing under its key', 'checks a replaced change anew beside the newest push’s check when the head cannot be read, and says so', 'leaves alone the check of a push that came after it read the head' and 'never points two checks at a baseline that will not exist: the second waits for the first one’s, and both compare against it'. That a running check is shared only by its own pull request, or by all when it names none, is the code’s own, at mayBeSharedWith.",
    limits:
      'One station with one task, two changes, two pull requests and, when only two ask, requests by none; four requests are all for one pull request, and come one after the other. Requests take turns to write, as the lock of the replay set makes them, and may write in another order than they were pushed in. The head is read when a request asks, and again when it looks again; no other push comes in between. A pull request without any check reads no head. Where the head is unknown, requests come one after the other and an old CI job had a check before: an old job that never had one, or a late first try, still stops the newer check there, as before this rule. No commit is a merge of the head, and no head is one that another commit was built on. Everyone hears of a new check before the next writes, or only after all wrote. The set and its prices stay as they are: a threshold is sized before a request waits for the lock, so if they change in between, two requests can still start a check each. No check fails, no person stops one, no baseline runs on alone, and no search has replays to reuse. A request that is refused, or fails after it kept its config, is in no history.',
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
    ...historiesOf(2, 1, [FINISH], { made: withOldJobs(2) }),
    ...historiesOf(3, 0, [], { made: withOldJobs(3) }),
    ...historiesOf(3, 1, [FINISH], {
      made: withOldJobs(3),
      overlaps: inTurn(3),
    }),
    ...historiesOf(4, 1, [FINISH], {
      made: withOldJobs(4),
      overlaps: inTurn(4),
    }),
    ...historiesOf(3, 0, [], {
      heardLate: true,
      made: withOldJobs(3),
      overlaps: inTurn(3),
    }),
    ...[requestsOf, withOldJobs].flatMap((madeOf) =>
      [3, 4].flatMap((count) =>
        historiesOf(count, 1, [FINISH], {
          headsUnknown: true,
          made: madeOf(count).filter((requests) =>
            requests.every(
              (each, at) => !each.isOldJob || isAskedAgain(requests, each, at),
            ),
          ),
          overlaps: inTurn(count),
        }),
      ),
    ),
  ].filter(endsWhatRuns),
  label: labelOf,
  model: modelOf,
  driver: noting(async (history: History, observe) => {
    const { requests, steps, heardLate, clocksDiffer, headsUnknown } = history;
    const station = new CheckedStation(true, 1);
    const answers = requests.map(() => 'none');
    // The check that the newest push of each pull request was answered, by the request that pushed it.
    const pushed = new Map<number | null, number>();
    const answered = new Map<number, number>();
    const started = () => [...station.checks.stored.values()];

    station.headsAreKnown = !headsUnknown;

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
        const request = requests[step.asks];

        if (!request.isOldJob) {
          station.comesToHead(request);
          pushed.set(request.pullRequest, step.asks);
        }
        await station.asks(step.asks, request);
      } else {
        const answer = await station.writesDown(step.writes);

        if (answer.outcome !== 'created' && answer.outcome !== 'reused') {
          throw new Error(answer.outcome);
        }

        const at = started().findIndex((each) => each.id.value === answer.id);

        answered.set(step.writes, at);
        const how =
          answer.outcome === 'reused'
            ? `check ${at}, which it has already`
            : answer.replayed
              ? `check ${at}, as before`
              : `check ${at}, started`;

        answers[step.writes] =
          `${how}${answer.pushNote !== undefined ? `, beside the newest as it is ${answer.pushNote.includes('not the newest push') ? 'older' : 'unknown'}` : ''}`;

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
      pullRequests: started().map((each) => each.ref.pullRequest),
      results,
      attempts: started().map((each) => each.attempt),
      replays: replays.filter((each) => !each.baseline).length,
      baselines: replays.filter((each) => each.baseline).length,
      configs: [...station.memory.candidates.values()].filter(
        (each) => each.kind === 'planned',
      ).length,
    } satisfies Said);

    const given = [...pushed.values()].map(
      (each) => results[answered.get(each) ?? -1],
    );

    observe(
      'newest',
      given.every((each) => each === 'running' || each === 'passed')
        ? 'runs or passed'
        : 'undecided',
    );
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
