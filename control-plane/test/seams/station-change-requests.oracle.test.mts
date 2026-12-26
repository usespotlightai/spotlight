// However two requests to test a change at a station overlap, each is answered as if they had come one after the other.
//
//   a person asks for a test; the same call is sent again before the first is answered // → both say it started, once
//   two people ask for two changes at the same moment                                  // → one starts, the other joins
//   a fix for a pattern is to replace a scheduled search, and breaks off               // → the scheduled search runs on
import type { StationChangeTestRequest } from '@replays/application/contracts/station-change-tests.contract';
import { STATION } from '@replays/domain/replays.fake-spec';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { AskedStation, type Left } from './station-changes-in-memory';

type Mode = 'test' | 'search';

// The same signal with a claim that a judge marks is another pattern.
type Pattern = 'P' | 'Q' | 'P with a claim';

interface Request {
  readonly by: 'Ann' | 'Bo' | 'Cleo';
  readonly name: string;
  // The prompt it proposes; null asks the search agent for a fix.
  readonly change: 'X' | 'Y' | null;
  readonly mode: Mode;
  readonly pattern: Pattern | null;
}

type Running = 'nothing' | 'a search of Cleo' | 'a search of the schedule';

type Meanwhile =
  | 'a person stops the search'
  | 'a person stops the search the second joined'
  | 'the station leaves the line'
  | 'the first request fails'
  | 'the first request is never finished';

// The first request goes on for some turns, then the second for some, or what happens meanwhile; then each to its end, the first one first.
interface History {
  readonly running: Running;
  readonly requests: readonly Request[];
  readonly turns: readonly number[];
  readonly meanwhile: Meanwhile | null;
  // What the day and the month have left for the two.
  readonly left?: Left;
}

interface Taken extends Request {
  readonly joinedAt: number | null;
}

// What a station holds, as a person who reads the rule would keep it.
interface State {
  readonly search: {
    readonly mode: Mode;
    readonly pattern: Request['pattern'];
    readonly counted: boolean;
    readonly taken: readonly Taken[];
  } | null;
  readonly gone: boolean;
  readonly counted: number;
  // Whether the month pays for no other search while this one runs.
  readonly tight: boolean;
  // Copies of configs that are kept: the live one each search starts from, and one for each change.
  readonly configs: number;
}

interface Said {
  readonly answers: readonly (string | null)[];
  // The names the running search tests or was asked for.
  readonly names: readonly string[] | null;
  readonly counted: number;
  readonly configs: number;
  readonly unsettled: number;
}

const ANN: Request = {
  by: 'Ann',
  name: 'one',
  change: 'X',
  mode: 'search',
  pattern: null,
};

const CLEO: Request = { ...ANN, by: 'Cleo', name: 'zero', change: 'Y' };

const EMPTY: State = {
  search: null,
  gone: false,
  counted: 0,
  tight: false,
  configs: 0,
};

const REQUESTS_PER_DAY = 5;

// A test with no agent has one iteration; a search has the three the line writes.
const ITERATIONS: Record<Mode, number> = { test: 1, search: 3 };

// An iteration tests two changes; one that waits for the search agent takes no place.
const PLACES = 2;

const answered = (
  { search }: State,
  { joinedAt, mode }: Taken,
  asked: Request,
): string =>
  joinedAt === null
    ? `started as a ${search?.mode ?? mode}`
    : `joined iteration ${joinedAt} as a ${asked.mode}`;

const joining = (
  state: State,
  search: NonNullable<State['search']>,
  asked: Request,
): readonly [State, string] => {
  const earlier = search.taken.find(
    (each) =>
      each.by === asked.by &&
      each.name === asked.name &&
      each.change === asked.change,
  );

  if (earlier && asked.pattern === search.pattern) {
    return [state, answered(state, earlier, asked)];
  }

  const changes = search.taken.filter((each) => each.change !== null).length;
  const iteration = asked.change === null && changes > 0 ? 2 : 1;

  if (
    asked.pattern !== null ||
    search.pattern !== null ||
    iteration > ITERATIONS[search.mode] ||
    (asked.change !== null && changes === PLACES)
  ) {
    return [state, 'refused'];
  }
  if (!search.counted && state.counted === REQUESTS_PER_DAY) {
    return [state, 'refused'];
  }
  if (search.taken.some((each) => each.name === asked.name)) {
    return [state, 'name taken'];
  }

  const taken = { ...asked, joinedAt: iteration };

  return [
    {
      ...state,
      search: { ...search, counted: true, taken: [...search.taken, taken] },
      counted: state.counted + (search.counted ? 0 : 1),
      configs: state.configs + (asked.change === null ? 0 : 1),
    },
    answered(state, taken, asked),
  ];
};

const asking = (state: State, asked: Request): readonly [State, string] => {
  if (state.gone) {
    return [state, 'station gone'];
  }
  // A search of the schedule that nobody joined gives way to a fix for a pattern.
  if (
    state.search &&
    (state.search.counted || state.search.taken.length > 0 || !asked.pattern)
  ) {
    return joining(state, state.search, asked);
  }

  if (
    state.counted === REQUESTS_PER_DAY ||
    (state.tight && state.search !== null)
  ) {
    return [state, 'refused'];
  }

  const taken = { ...asked, joinedAt: null };
  const started: State = {
    ...state,
    search: {
      mode: asked.mode,
      pattern: asked.pattern,
      counted: true,
      taken: [taken],
    },
    counted: state.counted + 1,
    configs: state.configs + (asked.change === null ? 1 : 2),
  };

  return [started, answered(started, taken, asked)];
};

const withLeft = (left: Left): State => ({
  ...EMPTY,
  counted: left === 'one request of the day' ? REQUESTS_PER_DAY - 1 : 0,
  tight: left === 'one search of the month',
});

const begunWith = (running: Running, left: Left): State => {
  const empty = withLeft(left);

  switch (running) {
    case 'nothing':
      return empty;
    case 'a search of Cleo':
      return asking(empty, CLEO)[0];
    case 'a search of the schedule':
      return {
        ...empty,
        search: { mode: 'search', pattern: null, counted: false, taken: [] },
        configs: 1,
      };
  }
};

const saidOf = (state: State, answers: readonly (string | null)[]): Said => ({
  answers,
  names: state.search && state.search.taken.map((each) => each.name).sort(),
  counted: state.counted,
  configs: state.configs,
  unsettled: 0,
});

const inTurn = (begun: State, [first, second]: History['requests']): Said => {
  const [once, answer] = asking(begun, first);
  const [twice, next] = asking(once, second);

  return saidOf(twice, [answer, next]);
};

const ended = (state: State, meanwhile: Meanwhile): State => ({
  ...state,
  search: null,
  gone: meanwhile === 'the station leaves the line',
});

interface Expected {
  // Once the first was answered before anything else came.
  readonly after: Said;
  // While it was not: any of these.
  readonly during: readonly Said[];
  // While it was not, but the search had taken it already.
  readonly taken?: readonly Said[];
}

const expectedOf = ({
  running,
  requests,
  meanwhile,
  left = 'plenty',
}: History): Expected => {
  const [first, second] = requests;
  const begun = begunWith(running, left);
  const [once, answer] = asking(begun, first);

  switch (meanwhile) {
    case null: {
      const [turned, next] = inTurn(begun, [second, first]).answers;

      return {
        after: inTurn(begun, requests),
        during: [
          inTurn(begun, requests),
          { ...inTurn(begun, [second, first]), answers: [next, turned] },
        ],
      };
    }
    case 'a person stops the search the second joined': {
      const [both, next] = asking(once, second);
      const [alone, own] = asking(begun, second);
      const after = saidOf(ended(both, meanwhile), [answer, next]);

      return {
        after,
        taken: [after],
        during: [saidOf(ended(alone, meanwhile), ['refused', own])],
      };
    }
    case 'a person stops the search':
    case 'the station leaves the line': {
      const stopped = ended(begun, meanwhile);
      const took = asking(ended(once, meanwhile), second);
      const none = asking(stopped, second);
      const after = saidOf(took[0], [answer, took[1]]);

      return {
        after,
        during: [
          after,
          inTurn(stopped, requests),
          saidOf(none[0], ['refused', none[1]]),
        ],
      };
    }
    case 'the first request fails':
    case 'the first request is never finished': {
      const took = asking(once, second);
      const without = asking(begun, second);
      const none = meanwhile === 'the first request fails' ? 'failed' : null;
      const after = saidOf(took[0], [answer, took[1]]);

      return {
        after,
        during: [
          after,
          saidOf(took[0], [none, took[1]]),
          saidOf(without[0], [none, without[1]]),
        ],
      };
    }
  }
};

const BO: Request = { ...ANN, by: 'Bo', name: 'two', change: 'Y' };
const FIX: Request = { ...ANN, mode: 'test', pattern: 'P' };

const FIRSTS: readonly Request[] = [
  ANN,
  { ...ANN, change: null },
  { ...ANN, mode: 'test' },
  FIX,
];

const secondsOf = (first: Request): readonly Request[] => [
  first,
  { ...first, by: 'Bo' },
  { ...first, change: 'Y' },
  BO,
  { ...BO, change: null },
  { ...first, mode: 'test', change: first.change ?? 'X', pattern: 'Q' },
];

const pairs = FIRSTS.flatMap((first) =>
  [
    ...secondsOf(first),
    // The same change, for no pattern or for another one.
    ...(first === FIX
      ? [
          { ...FIX, pattern: null },
          { ...FIX, pattern: 'P with a claim' as const },
        ]
      : []),
    ...(first.mode === 'test' && first !== FIX ? [FIX] : []),
  ].map((second) => [first, second] as const),
);

const upTo = (most: number): readonly number[] =>
  Array.from({ length: most }, (_, at) => at + 1);

// The place of Cleo's request, beside the two that overlap.
const CLEOS = 2;

// More turns than any request takes.
const TO_ITS_END = 30;

// The turns a request takes to start a search, or to join one; one that finds another search started meanwhile takes back its start, then joins.
const STARTS = 8;
const JOINS = 5;

const isSent = (one: Request, other: Request): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const overlapping: readonly History[] = pairs.flatMap((requests) => [
  ...upTo(STARTS).flatMap((first) =>
    upTo(STARTS + JOINS + 1).map((second) => ({
      running: 'nothing' as const,
      requests,
      turns: [first, second],
      meanwhile: null,
    })),
  ),
  ...upTo(JOINS).flatMap((first) =>
    upTo(JOINS).map((second) => ({
      running: 'a search of Cleo' as const,
      requests,
      turns: [first, second],
      meanwhile: null,
    })),
  ),
]);

// The day counts a search of the schedule once somebody joins it: two different requests that join it at the same moment are left out.
const joiningTheSchedule: readonly History[] = pairs.flatMap((requests) =>
  [
    ...(isSent(...requests) || requests.some((each) => each.pattern !== null)
      ? upTo(STARTS + 2)
      : []),
    TO_ITS_END,
  ].flatMap((first) =>
    (first === TO_ITS_END ? [1] : [1, 2, 3, 4, 6, 9, 12]).map((second) => ({
      running: 'a search of the schedule' as const,
      requests,
      turns: [first, second],
      meanwhile: null,
    })),
  ),
);

// Both join, and a person stops the search while the first is still at it.
const stoppedOnceJoined: readonly History[] = pairs
  .filter((requests) => requests.every((each) => each.pattern === null))
  .flatMap((requests) =>
    (['a search of Cleo', 'a search of the schedule'] as const).flatMap(
      (running) =>
        upTo(JOINS).map((first) => ({
          running,
          requests,
          turns: [first, TO_ITS_END],
          meanwhile: 'a person stops the search the second joined' as const,
        })),
    ),
  );

// The first takes the last request of the day, or what the month still pays for, while the second asks.
const atTheLast: readonly History[] = FIRSTS.flatMap((first) =>
  [first, { ...first, by: 'Bo' as const, name: 'two' }].map(
    (second) => [first, second] as const,
  ),
).flatMap((requests) => [
  ...(['one request of the day', 'one search of the month'] as const).flatMap(
    (left) =>
      upTo(STARTS).flatMap((first) =>
        upTo(STARTS + JOINS + 1).map((second) => ({
          running: 'nothing' as const,
          requests,
          turns: [first, second],
          meanwhile: null,
          left,
        })),
      ),
  ),
  ...upTo(STARTS).flatMap((first) =>
    upTo(STARTS).map((second) => ({
      running: 'a search of the schedule' as const,
      requests,
      turns: [first, second],
      meanwhile: null,
      left: 'one request of the day' as const,
    })),
  ),
  // The month pays for the search of the schedule, and for no fix beside it.
  ...(requests.some((each) => each.pattern !== null)
    ? upTo(STARTS).map((first) => ({
        running: 'a search of the schedule' as const,
        requests,
        turns: [first, TO_ITS_END],
        meanwhile: null,
        left: 'one search of the month' as const,
      }))
    : []),
]);

const interrupted: readonly History[] = pairs.flatMap((requests) =>
  (
    [
      ['nothing', STARTS],
      ['a search of Cleo', JOINS],
      ['a search of the schedule', STARTS],
    ] as const
  ).flatMap(([running, most]) =>
    upTo(most).flatMap((first) =>
      (
        [
          'a person stops the search',
          'the station leaves the line',
          'the first request fails',
          'the first request is never finished',
        ] as const
      ).map((meanwhile) => ({
        running,
        requests,
        turns: [first, TO_ITS_END],
        meanwhile,
      })),
    ),
  ),
);

const patternOf = (name: Pattern): PatternAim =>
  PatternAim.of({
    code: `{"mode":"failing-tool-call","failure":"${name[0]}"}`,
    shows: 'The run calls cat on a path that is not there',
    gate: 'yes',
    tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
    runs: [],
    claim: name === 'P with a claim' ? 'It finds each path it reads.' : null,
  });

const requestOf = (asked: Request): StationChangeTestRequest => ({
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  lineId: STATION.lineId,
  stationId: STATION.stationId,
  requester: UserId.of(`user_${asked.by}`),
  mode: asked.mode,
  name: asked.name,
  hypothesis: 'Fewer missed tests.',
  fields: asked.change === null ? {} : { prompt: `Build ${asked.change}.` },
  pattern: asked.pattern && patternOf(asked.pattern),
});

const wordsOf = (station: AskedStation, request: number): string | null => {
  const answer = station.answerOf(request);

  if (answer === null || answer === 'failed') {
    return answer;
  }

  switch (answer.outcome) {
    case 'started':
      return `started as a ${answer.mode}`;
    case 'joined':
      return `joined iteration ${answer.iteration} as a ${answer.mode}`;
    case 'refused':
      return answer.code === 'station-gone' ? 'station gone' : 'refused';
    case 'invalid':
      return answer.problems.every((each) =>
        each.reason.startsWith('names another candidate'),
      )
        ? 'name taken'
        : JSON.stringify(answer.problems);
  }
};

const namesIn = ({ search }: AskedStation): readonly string[] | null =>
  search &&
  [
    ...search.requested.map((each) => each.name.value),
    ...search.asks.map((each) => each.name.value),
  ].sort();

const inWords = ({ by, name, change, mode, pattern }: Request): string =>
  `${by} asks for ${change === null ? 'a fix' : `change ${change}`} named ${name} as a ${mode}${pattern === null ? '' : ` for pattern ${pattern}`}`;

oracleProperty({
  id: 'station-change-requests',
  law: {
    statement:
      'Two requests for a test at a station are answered, and leave the station, as if one had come after the other, however they overlap. The first starts a search, and the second joins it as one more candidate. The same request again, for the same pattern or again for none, gets the answer of the first, and a name that another candidate has is refused, as is a change that finds no place. A fix for a pattern joins no search and takes no other request, but a search of the schedule that nobody joined gives way to it, as it starts and not before: while the month has no room for both, or where the fix breaks off or another request comes first, the search of the schedule runs on. Each search counts once as a request of the day, and none starts once the day or the month has nothing left, but a request then still joins the search that took the last of it. Where a person stops the search, the station leaves the line, or a request breaks off, that request took effect or left nothing, and one that had not joined when the search stopped is not told that it did: no count, no config, and, once Spotlight looked for what nobody finished, nothing to settle.',
    authority:
      "station-change-tests.spec.ts: 'answers a retry of the same change by the same person with the earlier answer', 'adds a change to a running search, and refuses a name another candidate has', 'adds an ask to a running search for the agent iteration after the waiting requested candidate, and answers a retry with the earlier answer', 'counts a running search once a day: a change that joins it after the requests of the day takes no other (DOP-12)' and 'gives the station to a pattern’s search once calibrated: it stops as superseded, its run cancelled, and the pattern’s search starts'. station-change-tests.contract.ts: 'The search compares on this pattern, for Spotlight’s ask or a person’s own fix: it starts its own search, never joins one.' That a request which broke off leaves nothing is the code’s own, at PendingSearchSteps.",
    limits:
      'Two requests, of which one overlaps the other once, at a station whose live config stays as it is and whose search still replays it. A request reads right after it wrote. One that finds nothing left of the day or the month waits until the other is done; it looks only three times, so that a start which takes longer still lets it be refused. The one that a stop or the end of the station overtakes may be refused. What a request that broke off holds of the month is not looked at: it ends on its own. Left out as an open question: two different requests that join a search of the schedule at the same moment while the day has room for more, which count twice. What the replay set takes in for a fix that replaces a search, and one that it cannot take in, are left to plain specs. A search that ends with a result of its own while a request comes is left to plain specs. Who may ask is not checked here.',
  },
  owns: [
    'src/contexts/replays/application/services/station-change-tests.service.ts#StationChangeTests.request',
    'src/contexts/replays/application/services/start-search.service.ts#StartSearch.begin',
    'src/contexts/replays/application/services/pending-search-steps.service.ts#PendingSearchSteps.processDue',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.earlierRequests',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.earlierAsk',
  ],
  histories: [
    ...overlapping,
    ...joiningTheSchedule,
    ...atTheLast,
    ...stoppedOnceJoined,
    ...interrupted,
  ],
  label: ({ running, requests, turns, meanwhile, left = 'plenty' }) =>
    `${running} runs, ${left} left; ${inWords(requests[0])}, for ${turns[0]} turns; ${meanwhile === null ? '' : `${meanwhile}; `}${inWords(requests[1])}, for ${turns[1]} turns; both go on`,
  model: expectedOf,
  driver: noting(
    async ({ running, requests, turns, meanwhile, left }: History, observe) => {
      const station = new AskedStation(left);
      const asked = requests.map(requestOf);
      const goesOn = async (request: number, most: number) => {
        for (
          let turn = 0;
          turn < most &&
          station.answerOf(request) === null &&
          (turn === 0 || !station.waits(request));
          turn += 1
        ) {
          await station.goesOn(request, asked[request]);
        }
      };

      if (running === 'a search of Cleo') {
        for (let turn = 0; turn < TO_ITS_END; turn += 1) {
          await station.goesOn(CLEOS, requestOf(CLEO));
        }
      } else if (running === 'a search of the schedule') {
        station.searchesByItself();
      }

      await goesOn(0, turns[0]);
      observe(
        'order',
        station.answerOf(0) !== null
          ? 'after'
          : namesIn(station)?.includes(requests[0].name)
            ? 'taken'
            : 'during',
      );

      switch (meanwhile) {
        case 'a person stops the search':
          await station.stops();
          break;
        case 'the station leaves the line':
          await station.leaves();
          break;
        case 'the first request fails':
          await station.goesOn(0, asked[0], true);
          break;
        case 'a person stops the search the second joined':
          await goesOn(1, TO_ITS_END);
          await station.stops();
          break;
        case 'the first request is never finished':
        case null:
          break;
      }

      if (meanwhile === null) {
        await goesOn(1, turns[1]);
      }
      if (meanwhile !== 'the first request is never finished') {
        await goesOn(0, TO_ITS_END);
      }
      await goesOn(1, TO_ITS_END);
      // One that waited for the other goes on once that one is done.
      while (station.waits(0) || station.waits(1)) {
        await goesOn(0, TO_ITS_END);
        await goesOn(1, TO_ITS_END);
      }

      // Only what nobody finished is left to the job that settles it.
      if (
        meanwhile === 'the first request fails' ||
        meanwhile === 'the first request is never finished'
      ) {
        await station.settles();
      }

      const { schedule, memory } = station;

      observe('said', {
        answers: [wordsOf(station, 0), wordsOf(station, 1)],
        names: namesIn(station),
        counted: schedule?.requests?.counted.length ?? 0,
        configs: memory.candidates.size,
        unsettled: schedule?.pendingSteps.length ?? 0,
      } satisfies Said);
    },
  ),
  check: (
    _history,
    observations,
    { after, during, taken = during },
  ): Verdict => {
    const said = seen(observations, 'said');
    const order = seen(observations, 'order');
    const allowed =
      order === 'after' ? [after] : order === 'taken' ? taken : during;

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      (allowed.some((each) => JSON.stringify(each) === JSON.stringify(said))
        ? null
        : differs('said', 'as if one after the other', said, allowed)) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a request breaks',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'as if one after the other',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});
