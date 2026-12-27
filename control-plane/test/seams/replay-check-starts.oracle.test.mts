// A change is checked once, however many ask for it, also when they ask at the same moment, and the newest push of a pull request always has a check that runs or decided.
//
//   two CI jobs ask to check the same change; both write        // → one check, which both read
//   a push is checked, a later push starts another               // → the first check stops, its replay too
//   A passes, B is checked, A is pushed again                    // → the check of A answers, that of B stops
//   A is checked, B replaces it, A is pushed again               // → A is checked anew, also under its old key
//   A passes, B is checked, the old CI job of A runs again       // → the check of A answers, that of B runs on
//   A, B and C are pushed before a job asks                      // → only C is checked
//   two plans of one commit are checked, their jobs run again    // → each is answered its own check
//   a job asks with a commit of the base branch                  // → it is checked, as no push overtook it
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  type Change,
  type CheckRequest,
  CheckedStation,
  OF_THE_BASE,
  pushOf,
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
  readonly heads: Heads;
}

// What GitHub says is at the head of a pull request when a push asks for its check: that push, nothing, the push after it, the last push of all, or the one before until it asks a second time.
type Heads = 'own' | 'unknown' | 'next' | 'last' | 'behind';

const HEADS: Record<Heads, string | null> = {
  own: null,
  unknown: 'GitHub never says what is at the head',
  next: 'each next push is there before a job asks',
  last: 'every push is there before a job asks',
  behind: 'GitHub shows a push only when it asks again',
};

const CHANGES: readonly Change[] = ['A', 'B'];
const other = (change: Change): Change =>
  ({ A: 'B', B: 'A', C: 'D', D: 'C' } as const)[change];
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

// Pushes of one pull request in quick succession, the first of them for change A.
const pushesOf = (count: number): (readonly CheckRequest[])[] => {
  let made: (readonly CheckRequest[])[] = [[]];

  for (let at = 0; at < count; at += 1) {
    made = made.flatMap((before) =>
      (['A', 'B', 'C'] as const)
        .filter((change) => at > 0 || change === 'A')
        .map((change) => [
          ...before,
          { change, pullRequest: 1, key: `request-${at}` },
        ]),
    );
  }

  return made;
};

// One pull request with two pushes, each with a plan of every change, asked for in any order; an old request is sent again, or each is a new one.
const plansOf = (
  count: number,
  isSentAgain: boolean,
): (readonly CheckRequest[])[] => {
  let made: (readonly CheckRequest[])[] = [[]];

  for (let at = 0; at < count; at += 1) {
    made = made.flatMap((before) =>
      ['push-0', 'push-1'].flatMap((commit) =>
        (['A', 'B', 'C'] as const)
          .filter((change) => at > 0 || (change === 'A' && commit === 'push-0'))
          .map((change) => [
            ...before,
            {
              change,
              pullRequest: 1,
              commit,
              key: isSentAgain ? `${commit}-${change}` : `request-${at}`,
            },
          ]),
      ),
    );
  }

  return made.filter((requests) =>
    requests.some((one) =>
      requests.some(
        (other) => one.commit === other.commit && one.change !== other.change,
      ),
    ),
  );
};

// Pushes of one pull request, and CI jobs that name the last commit of the base branch instead of a push.
const withJobsOfTheBase = (count: number): (readonly CheckRequest[])[] => {
  let made: (readonly CheckRequest[])[] = [[]];

  for (let at = 0; at < count; at += 1) {
    made = made.flatMap((before) =>
      CHANGES.flatMap((change) =>
        [{}, { commit: OF_THE_BASE }].map((of) => [
          ...before,
          { change, pullRequest: 1, key: `request-${at}`, ...of },
        ]),
      ),
    );
  }

  return made.filter((requests) =>
    requests.some((each) => each.commit === OF_THE_BASE),
  );
};

// Two plans, A or B and C or D, that up to five pushes of one pull request change or leave alone, each push with a job for both in any order. A job may come late, once a newer push has asked.
const seededHistories = (count: number, seed: number): readonly History[] => {
  const found = new Map<string, History>();
  let state = seed;
  const below = (most: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;

    return (state >>> 16) % most;
  };

  while (found.size < count) {
    const requests: CheckRequest[] = [];
    const steps: Step[] = [];
    const heardLate = below(6) === 0;
    let plans: readonly Change[] = ['A', 'C'];
    let late: CheckRequest[] = [];

    for (let push = 0; push < 2 + below(4); push += 1) {
      if (push > 0 && below(3) === 0) {
        plans =
          below(2) === 0
            ? [other(plans[0]), plans[1]]
            : [plans[0], other(plans[1])];
      }

      const jobs = (below(2) === 0 ? plans : [plans[1], plans[0]]).map(
        (change): CheckRequest => ({
          change,
          pullRequest: 1,
          commit: `push-${push}`,
          key: `push-${push}-${change}`,
        }),
      );
      const isLate = below(5) === 0;

      for (const job of [...jobs.slice(0, isLate ? 1 : 2), ...late]) {
        steps.push({ asks: requests.length }, { writes: requests.length });
        requests.push(job);
        if (!heardLate && below(5) === 0) {
          steps.push(FINISH);
        }
      }
      late = isLate ? [{ ...jobs[1], isOldJob: true }] : [];
    }

    const history: History = {
      requests,
      steps,
      heardLate,
      clocksDiffer: false,
      heads: 'own',
    };

    found.set(JSON.stringify(history), history);
  }

  return [...found.values()];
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
    heads = 'own',
    made = requestsOf(count),
    overlaps = overlapsOf(count),
  }: Partial<Pick<History, 'heardLate' | 'clocksDiffer' | 'heads'>> & {
    readonly made?: readonly (readonly CheckRequest[])[];
    readonly overlaps?: readonly (readonly Step[])[];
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
            heads,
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
  // The push it was started for.
  readonly commit: string;
  readonly change: Change;
  readonly pullRequest: number | null;
  readonly ceiling: number;
  result: 'running' | 'passed' | 'undecided';
  // How often it answered the newest push again while it ran.
  answered: number;
  // Whether it came on top of what the rules before this one start, and whether one that did stopped it.
  readonly isOnTop: boolean;
  wasStoppedOnTop: boolean;
}

interface Said {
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
  // How many checks its key had; and how many the other changes of its pull request, with how often they answered again.
  readonly keyed: number;
  readonly known: number;
  readonly ceiling: number;
  // The check that its key answers, or that its change has.
  readonly before: number | null;
  readonly has: number | null;
  // Whether the rules before this one had an answer.
  readonly hadAnswer: boolean;
}

// What GitHub names at the head from when this request asks, by the key of its request; undefined when it stays as it was.
const headFor = (
  { requests, steps, heads }: History,
  asks: number,
): CheckRequest | undefined => {
  const request = requests[asks];
  const pushes = requests.filter((each) => !each.isOldJob);

  if (
    request.isOldJob ||
    request.commit === OF_THE_BASE ||
    request.pullRequest === null
  ) {
    return undefined;
  }
  if (heads === 'next' || heads === 'last') {
    const at = pushes.indexOf(request);

    return pushes[
      heads === 'last' ? pushes.length - 1 : Math.min(at + 1, pushes.length - 1)
    ];
  }
  if (heads === 'behind') {
    const asked = steps
      .slice(
        0,
        steps.findIndex(
          (step) =>
            typeof step === 'object' && 'asks' in step && step.asks === asks,
        ),
      )
      .flatMap((step) =>
        typeof step === 'object' && 'asks' in step ? [requests[step.asks]] : [],
      )
      .filter((each) => each.pullRequest === request.pullRequest);

    return asked.includes(request)
      ? request
      : (asked.slice(-1)[0] ?? { ...request, key: 'a push from before' });
  }

  return request;
};

const OVERTAKEN = 'no check, as a newer push is there';

// What each request is answered, and how many of the checks may come on top of those that the rules before this one start.
const followed = (history: History): { said: Said; onTop: number } => {
  const { requests, steps, heardLate } = history;
  const checks: Checked[] = [];
  const answers: string[] = requests.map(() => 'none');
  // The checks each key was answered, the newest last.
  const keys = new Map<string, readonly number[]>();
  // The commit at the head of each pull request, by the key of its request.
  const atHead = new Map<number, string>();
  const looks = new Map<number, Look>();
  let ceiling = 30;
  let onTop = 0;
  let wasRefused = false;

  const isOfOtherPush = (each: Checked, commit: string) =>
    each.commit !== commit;

  const isOfOtherChange = (each: Checked, change: Change, of: number | null) =>
    of !== null && each.pullRequest === of && each.change !== change;

  // Stopped for a later push, or about to be: a check of that push exists. For who asks, what only another plan of their own commit replaced is not.
  const isReplaced = (at: number, request: CheckRequest): boolean => {
    const { result, change, pullRequest } = checks[at];
    const later = checks
      .slice(at + 1)
      .filter((each) => isOfOtherChange(each, change, pullRequest));

    return (
      result !== 'passed' &&
      later.some((each) => isOfOtherPush(each, pushOf(request)))
    );
  };

  // Where the head cannot be known, a check that is about to stop is still the answer.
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
        (standing === 'unknown' || !isReplaced(at, request)) &&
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
    among: readonly Checked[],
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

  const heard = (at: number): void => {
    const { change, pullRequest, isOnTop } = checks[at];
    const stopped = running(change, pullRequest, checks.slice(0, at));

    stop(stopped);
    for (const each of stopped) {
      each.wasStoppedOnTop = isOnTop;
    }
  };

  const checksOf = ({ change, pullRequest }: CheckRequest): number =>
    pullRequest === null
      ? 0
      : checks
          .filter((each) => isOfOtherChange(each, change, pullRequest))
          .reduce((sum, each) => sum + 1 + each.answered, 0);

  const keyedTo = ({ key }: CheckRequest): readonly number[] =>
    keys.get(key) ?? [];

  const lookOf = (request: CheckRequest): Look => {
    const { pullRequest } = request;
    const known = checksOf(request);
    const head =
      pullRequest === null ||
      history.heads === 'unknown' ||
      request.commit === OF_THE_BASE
        ? undefined
        : atHead.get(pullRequest);
    const beside: Standing = head === undefined ? 'unknown' : 'older';
    const standing: Standing =
      pullRequest === null || head === pushOf(request) ? 'newest' : beside;
    const [last = null] = keyedTo(request).slice(-1);

    return {
      standing,
      keyed: keyedTo(request).length,
      known,
      ceiling,
      before:
        last !== null && (standing === 'unknown' || !isReplaced(last, request))
          ? last
          : null,
      has: checkOf(request, ceiling, standing),
      hadAnswer: last !== null || checkOf(request, ceiling, 'unknown') !== null,
    };
  };

  // Whether the request is answered now; else it looks again.
  const writes = (at: number, look: Look, hadAnswer: boolean): boolean => {
    const request = requests[at];
    const { change, pullRequest, key } = request;
    const { standing } = look;
    const mayStop = standing === 'newest';
    const isOutdated = mayStop && checksOf(request) > look.known;

    const answer = (check: number, how: string): boolean => {
      if (mayStop && (isOutdated || isReplaced(check, request))) {
        return false;
      }
      if (mayStop) {
        if (
          checks[check].result === 'running' &&
          checks[check].pullRequest === pullRequest
        ) {
          checks[check].answered += 1;
        }
      }

      answers[at] = `check ${check}, ${how}`;

      return true;
    };
    const starts = (check: number): void => {
      keys.set(key, [...keyedTo(request), check]);
    };

    if (look.before !== null) {
      return answer(look.before, 'as before');
    }
    if (standing === 'older' && look.has === null) {
      wasRefused = true;
      answers[at] = OVERTAKEN;

      return true;
    }

    // The same request, sent twice at once, wrote first.
    if (keyedTo(request).length > look.keyed) {
      return answer(keyedTo(request).slice(-1)[0], 'as before');
    }

    if (look.has === null && isOutdated) {
      return false;
    }

    const has = look.has ?? checkOf(request, look.ceiling, standing);

    if (has !== null) {
      if (!answer(has, 'which it has already')) {
        return false;
      }
      starts(has);

      return true;
    }

    // Its key or its change had a check, which stopped or is about to; or a check that came on top stopped it; or an overtaken push left none that this one could use.
    const isOnTop =
      wasRefused ||
      hadAnswer ||
      checks.some((each) => each.change === change && each.wasStoppedOnTop);

    onTop += isOnTop ? 1 : 0;
    checks.push({
      commit: pushOf(request),
      change,
      pullRequest,
      ceiling: look.ceiling,
      result: 'running',
      answered: 0,
      isOnTop,
      wasStoppedOnTop: false,
    });
    starts(checks.length - 1);
    answers[at] = `check ${checks.length - 1}, started`;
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
      const pushed = headFor(history, step.asks);

      if (pushed && pushed.pullRequest !== null) {
        atHead.set(pushed.pullRequest, pushOf(pushed));
      }
      looks.set(step.asks, lookOf(requests[step.asks]));
    } else {
      let look = looks.get(step.writes) ?? lookOf(requests[step.writes]);
      const { hadAnswer } = look;

      while (!writes(step.writes, look, hadAnswer)) {
        look = lookOf(requests[step.writes]);
      }
    }
  }

  if (heardLate) {
    checks.forEach((_, at) => heard(at));
  }

  const said = {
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

  return { said, onTop };
};

const modelOf = (history: History): Said => followed(history).said;

// Where GitHub names no head, the rules are those from before this one. So many checks they start, and those of the named cases come on top.
const mostChecksOf = (history: History): number =>
  modelOf({ ...history, heads: 'unknown' }).replays + followed(history).onTop;

const labelOf = ({
  requests,
  steps,
  heardLate,
  clocksDiffer,
  heads,
}: History): string =>
  [
    ...steps,
    ...(heardLate ? ['only then are the checks heard of'] : []),
    ...(clocksDiffer ? ['each clock is behind the one before'] : []),
    ...[HEADS[heads]].filter((each) => each !== null),
  ]
    .map((step) => {
      if (typeof step === 'string') {
        return step;
      }
      if ('writes' in step) {
        return `${step.writes} writes`;
      }

      const { change, pullRequest, key, isOldJob, commit } =
        requests[step.asks];

      return `${step.asks}${isOldJob ? ', an old CI job,' : ''} asks for ${change} of ${pullRequest === null ? 'no pull request' : `pull request ${pullRequest}`} (${key}${commit === undefined ? '' : `, ${commit}`})`;
    })
    .join('; ');

oracleProperty({
  id: 'replay-check-starts',
  law: {
    statement:
      'A change that already has a check, under the same ceiling and decided or still running for the same pull request or for none, is answered that check, also when both were asked for at the same moment; any other change of the newest push starts one. A running check that a later push of its pull request replaced, or is about to, answers the newest push no more: the change is checked anew, once, also for a request with the key of the replaced check. A request sent again is otherwise answered as the first time. Two plans of one commit are no pushes that replace each other: a new check of one still stops that of the other, but the stopped one stays the answer to its plan as long as that commit asks. Only a check that starts stops the running checks of the other changes of its pull request; one that answers again stops none. The newest push is the one that GitHub names at the head: once all its plans asked, the check of at least one of them runs on or has decided. An older push starts no check, however many there are: it is answered the check that its key or its change has, if that runs or decided, and otherwise is told that a newer push is there; if GitHub names it at the head by the time it asks again, it is the newest. Where GitHub does not name the head, and for a commit that the base branch holds, which is no push of the pull request, a request is answered as if nobody had asked for it: with the check of its key, also one that was replaced, or with one of its change that runs or decided, and only a change without any starts one, which stops the others. So a push that is not known to be the newest never starts a check while its change has an answer, however often and under however many keys it asks. In all, no more checks start than under the rules before this one, which are those for a push of an unknown place, but for three cases: a check in place of one that a later push stopped or is about to stop; one in place of a check that such an extra one stopped; and one for a push after an overtaken one was refused, as that left no check to use. Each check is replayed once, the live config is replayed once for all of them, and only the configs of these checks are kept.',
    authority:
      "The owner decided on 26 December 2026 that a replaced check answers no more; the coordinator of this work that an answer stops no other check, that only the newest push gets such a new check, that an older one starts none, that one whose place is unknown is checked as before, also a commit of the base branch, and that a stopped check stays the answer when the one that replaced it is of the same commit. replay-checks.controller.ts: 'a change already checked against the same live config answers its check', and 'a retry with the same key and body answers the check the first attempt started, and starts nothing more'. replay-check.handlers.spec.ts: 'answers the check a change already has while it runs, passed or failed on the same set runs and threshold, even once the set was renamed', 'stops the replay of an earlier check of the same pull request once a later change of it starts a check', 'stops no other check when one that passed answers again, asked with %s', 'checks neither again for pushes that change neither, when %s is asked for first', 'shares the check that the same change got while it waited, also when the line raised its ceiling meanwhile', 'starts a check of its own while the first runs, once a later push has one that will stop the first', 'is checked anew under the key of a check that was replaced, and answers that one from then on', 'starts no check and stops none when its commit has none, and says that a newer push is there', 'starts no check for the first of two quick pushes, when the second is there before it asks', 'is checked under the same key once GitHub shows that it was the newest push after all', 'answers the check that a later push replaced to its key, and starts nothing', 'answers each its own check when their jobs run again, and starts nothing', 'leaves the check of the other plan alone when one that passed answers again', 'checks a commit of the base branch, which some CI jobs name, as before', 'starts one check for a replaced change however many keys ask, and stops those before it' and 'never points two checks at a baseline that will not exist: the second waits for the first one’s, and both compare against it'. That a running check is shared only by its own pull request, or by all when it names none, is the code’s own, at mayBeSharedWith.",
    limits:
      'One station with one task, four changes, two pull requests and, when only two ask, requests by none; four and more requests are all for one pull request, and come one after the other. The histories of two plans that several pushes change or leave alone are 800 seeded ones, not all. Requests take turns to write, as the lock of the replay set makes them, and may write in another order than they were pushed in. The head is read when a request asks, and again when it looks again; no other push comes in between. That the CLI asks a second time is tested there. A push that GitHub does not show yet always looks older, as after a force push: after another push it holds the head and its place is unknown. No commit is a try merge. All running replays end at the same moment, and GitHub names the head always or never. If GitHub is silent, the newest push can be left with a stopped check, as before this rule. Everyone hears of a new check before the next writes, or only after all wrote. The set and its prices stay as they are: a threshold is sized before a request waits for the lock, so if they change in between, two requests can still start a check each. When a commit with two plans is pushed again and only one of them asks, that one can be answered a stopped check. An old key can answer a stopped check though one of the same change and commit runs under a newer key, as before. The bound on the checks lets every check after a refusal count as extra. A check for a commit of the base branch stops that of the newest push and is stopped by it, as before. No check fails, so that one that failed answers like one that passed is only in the specs; no person stops one, no baseline runs on alone, and no search has replays to reuse. A request that is refused for another reason, or fails after it kept its config, is in no history.',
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
    ...[2, 3, 4].flatMap((count) =>
      [requestsOf, withOldJobs].flatMap((madeOf) =>
        historiesOf(count, 1, [FINISH], {
          heads: 'unknown',
          made: madeOf(count),
          overlaps: inTurn(count),
        }),
      ),
    ),
    ...historiesOf(3, 0, [], { heads: 'unknown' }),
    ...historiesOf(3, 0, [], {
      heads: 'unknown',
      heardLate: true,
      overlaps: inTurn(3),
    }),
    // Pushes of up to three changes, each checked when it is pushed, or overtaken before its job asks.
    ...(['own', 'next', 'last', 'unknown'] as const).flatMap((heads) => [
      ...historiesOf(3, 1, [FINISH], { heads, made: pushesOf(3) }),
      ...historiesOf(5, 1, [FINISH], {
        heads,
        made: pushesOf(5),
        overlaps: inTurn(5),
      }),
    ]),
    ...[3, 4].flatMap((count) =>
      historiesOf(count, 1, [FINISH], {
        heads: 'behind',
        overlaps: inTurn(count),
      }),
    ),
    ...historiesOf(3, 0, [], { heads: 'behind' }),
    ...[true, false].flatMap((isSentAgain) => [
      ...historiesOf(4, 1, [FINISH], {
        made: plansOf(4, isSentAgain),
        overlaps: inTurn(4),
      }),
      ...historiesOf(2, 0, [], { made: plansOf(2, isSentAgain) }),
      ...historiesOf(3, 0, [], {
        heardLate: true,
        made: plansOf(3, isSentAgain),
        overlaps: inTurn(3),
      }),
    ]),
    ...historiesOf(2, 1, [FINISH], { made: withJobsOfTheBase(2) }),
    ...historiesOf(3, 1, [FINISH], {
      made: withJobsOfTheBase(3),
      overlaps: inTurn(3),
    }),
    ...seededHistories(800, 20_261_227),
  ].filter(endsWhatRuns),
  label: labelOf,
  model: modelOf,
  driver: noting(async (history: History, observe) => {
    const { requests, steps, heardLate, clocksDiffer, heads } = history;
    const station = new CheckedStation(true, 1);
    const answers = requests.map(() => 'none');
    // The push at the head of each pull request, and the check that each was answered last.
    const atHead = new Map<number, string>();
    const answered = new Map<string, number>();
    // How many checks were started for a push that was not known to be the newest, though it had an answer or was older.
    let needless = 0;
    const started = () => [...station.checks.stored.values()];
    // Which requests asked for the newest push, as far as GitHub said.
    const askedAsNewest = new Set<number>();

    station.headsAreKnown = heads !== 'unknown';

    // Whether the change has a check now that answers whoever asks for it: that runs for the same pull request or for none, or passed.
    const hasAnswer = async (
      { change, pullRequest }: CheckRequest,
      under: number,
    ): Promise<boolean> => {
      for (const each of started()) {
        const result = await station.resultOf(each);
        const isOwn =
          each.ref.pullRequest === null || each.ref.pullRequest === pullRequest;

        if (
          station.isCheckOf(each, change) &&
          each.threshold.ceiling.amount === under &&
          (result === 'passed' || (result === 'running' && isOwn))
        ) {
          return true;
        }
      }

      return false;
    };
    const headOf = ({
      pullRequest,
      commit,
    }: CheckRequest): string | undefined =>
      pullRequest === null || heads === 'unknown' || commit === OF_THE_BASE
        ? undefined
        : atHead.get(pullRequest);
    const isAtHead = (request: CheckRequest): boolean =>
      request.pullRequest === null || headOf(request) === pushOf(request);
    // The requests for the newest push of each pull request since it is there.
    const askedSince = new Map<number, Set<CheckRequest>>();
    const ceilings = new Map<number, number>();
    let ceiling = 30;

    for (const step of steps) {
      if (clocksDiffer) {
        station.clockFallsBack();
      } else {
        station.minutePasses();
      }

      if (step === FINISH) {
        station.finishes();
      } else if (step === RAISE) {
        ceiling = 60;
        station.writes(ceiling);
      } else if ('asks' in step) {
        const request = requests[step.asks];
        const pushed = headFor(history, step.asks);

        if (pushed && pushed.pullRequest !== null) {
          station.comesToHead(pushed);
          if (atHead.get(pushed.pullRequest) !== pushOf(pushed)) {
            askedSince.set(pushed.pullRequest, new Set());
          }
          atHead.set(pushed.pullRequest, pushOf(pushed));
        }
        ceilings.set(step.asks, ceiling);
        if (isAtHead(request)) {
          askedAsNewest.add(step.asks);
          if (request.pullRequest !== null) {
            askedSince.get(request.pullRequest)?.add(request);
          }
        }
        await station.asks(step.asks, request);
      } else {
        const request = requests[step.writes];
        const { key } = request;
        const head = headOf(request);
        const had =
          answered.has(key) ||
          (await hasAnswer(request, ceilings.get(step.writes) ?? ceiling));
        const before = started().length;
        const answer = await station.writesDown(step.writes);

        if (
          !askedAsNewest.has(step.writes) &&
          !isAtHead(request) &&
          (head !== undefined || had)
        ) {
          needless += started().length - before;
        }

        if (answer.outcome === 'not-newest-push') {
          answers[step.writes] = OVERTAKEN;
          continue;
        }
        if (answer.outcome !== 'created' && answer.outcome !== 'reused') {
          throw new Error(answer.outcome);
        }

        const at = started().findIndex((each) => each.id.value === answer.id);

        answered.set(key, at);
        if (answer.outcome === 'reused') {
          answers[step.writes] = `check ${at}, which it has already`;
        } else {
          answers[step.writes] =
            `check ${at}, ${answer.replayed ? 'as before' : 'started'}`;
        }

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

    observe('needless', needless);
    observe('checks', started().length);

    // Where the head is known, whether each newest push whose plans all asked was answered a check that runs or passed. A check for a commit of the base branch may stop it, as before.
    const given =
      heads === 'unknown' ||
      requests.some((each) => each.commit === OF_THE_BASE)
        ? []
        : [...atHead].flatMap(([pullRequest, commit]) => {
            const asked = [...(askedSince.get(pullRequest) ?? [])];
            const changes = new Set(asked.map((each) => each.change));
            const haveAllAsked = requests
              .filter(
                (each) =>
                  each.pullRequest === pullRequest && pushOf(each) === commit,
              )
              .every((each) => changes.has(each.change));

            return asked.length > 0 && haveAllAsked
              ? [asked.map(({ key }) => results[answered.get(key) ?? -1])]
              : [];
          });

    observe(
      'newest',
      given.every((each) =>
        each.some((result) => result === 'running' || result === 'passed'),
      )
        ? 'runs or passed'
        : 'undecided',
    );
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'newest',
      'the newest push has a check that runs or passed',
      seen(observations, 'newest') === 'undecided',
      false,
    ) ??
    differs(
      'needless',
      'an older push starts no check, and one of an unknown place none while its change has an answer',
      seen(observations, 'needless'),
      0,
    ) ??
    differs(
      'checks',
      'no more checks than before, but in the named cases',
      Number(seen(observations, 'checks')) > mostChecksOf(history),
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
      name: 'an older push started a check',
      law: 'an older push starts no check, and one of an unknown place none while its change has an answer',
      history: { enumerated: 0 },
      corrupt: saying('needless', 1),
    },
    {
      name: 'one check more than the named cases may cost',
      law: 'no more checks than before, but in the named cases',
      history: { enumerated: 0 },
      corrupt: saying('checks', 1_000),
    },
    {
      name: 'nothing is checked',
      law: 'each change is checked once',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});
