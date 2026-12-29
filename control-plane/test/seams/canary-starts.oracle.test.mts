// However the starts of two canaries overlap, and whatever ends one meanwhile, they come out as if they had come one after the other.
//
//   a person and a review approve one pull request at the same moment    // → one canary starts, and both get it
//   two pull requests are approved at one station                        // → one starts, the other hears that the station has a canary
//   a pull request closes and opens again, and Spotlight hears of the close late   // → the canary from before the close ends, one started since goes on
//   a server dies while it starts one                                    // → the canary and its variant are both there, or neither
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  type Approval,
  CanaryStations,
  type Place,
} from './canary-starts-in-memory';
import { noting, orders, saying, seen } from './histories';

type PullRequest = 'one' | 'two' | 'three';

type Meanwhile =
  | 'a person closes the pull request'
  | 'it closes and opens again'
  | 'the live config changes'
  | 'the line turns canaries off'
  | 'a person stops the canary'
  | 'the server of the first dies';

// The first start goes on for some turns, then the second for some, or what happens meanwhile; then each to its end, the first one first.
interface History {
  readonly approvals: readonly (Approval & {
    readonly pullRequest: PullRequest;
  })[];
  readonly turns: readonly number[];
  // How many canaries the month still pays for.
  readonly room: number;
  readonly meanwhile: Meanwhile | null;
  // For how many turns the close is heard before the pull request opens again; the rest of it once the second start had its turns.
  readonly heard: number;
  // What an old crash left at the first station.
  readonly left: 'nothing' | 'a variant' | 'a variant that ended';
}

// What happens at once.
type Happens =
  | Exclude<Meanwhile, 'it closes and opens again'>
  | 'it opens again';

// What a line runs, as a person who reads the rules would keep it.
interface State {
  // The pull request whose canary runs at each station; an old variant that still holds the station counts as another.
  readonly at: Readonly<Record<Place, PullRequest | 'an old variant' | null>>;
  readonly room: number;
  // Why no canary may run for a pull request.
  readonly hindered: Partial<Record<PullRequest, string>>;
  readonly started: number;
}

// Every reason that holds is a true one, and any of them may be told.
type Answer = readonly string[] | null;

interface Outcome {
  readonly answers: readonly Answer[];
  readonly at: State['at'];
  readonly started: number;
}

// More turns than any start takes.
const TO_ITS_END = 60;

const STATIONS: Record<PullRequest, Place> = { one: 'A', two: 'A', three: 'B' };

const OLD = 'an old variant';

const begunWith = ({ room, left }: History): State => ({
  at: { A: left === 'a variant' ? OLD : null, B: null },
  room,
  hindered: {},
  started: 0,
});

const running = ({ at }: State): number =>
  Object.values(at).filter((each) => each !== null && each !== OLD).length;

const approving = (
  state: State,
  pullRequest: PullRequest,
): readonly [State, readonly string[]] => {
  const place = STATIONS[pullRequest];
  const now = state.at[place];
  const why = state.hindered[pullRequest];

  if (now === pullRequest) {
    return [state, ['started']];
  }

  const against = [
    ...(why === undefined ? [] : [why]),
    ...(now === null ? [] : ['station-has-canary']),
    ...(running(state) === state.room ? ['canary-month-spent'] : []),
  ];

  return against.length > 0
    ? [state, against]
    : [
        {
          ...state,
          at: { ...state.at, [place]: pullRequest },
          started: state.started + 1,
        },
        ['started'],
      ];
};

const ending = (
  state: State,
  meanwhile: Happens,
  pullRequest: PullRequest,
): State => {
  const place = STATIONS[pullRequest];
  const stopping = (which: readonly PullRequest[], why: string): State => ({
    ...state,
    at: {
      A: which.some((each) => each === state.at.A) ? null : state.at.A,
      B: which.some((each) => each === state.at.B) ? null : state.at.B,
    },
    hindered: Object.fromEntries(which.map((each) => [each, why])),
  });

  switch (meanwhile) {
    case 'a person closes the pull request':
      return stopping([pullRequest], 'pull-request-not-open');
    case 'the live config changes':
      return stopping(
        (['one', 'two', 'three'] as const).filter(
          (each) => STATIONS[each] === place,
        ),
        'live-changed',
      );
    case 'the line turns canaries off':
      return stopping(['one', 'two', 'three'], 'canary-off');
    case 'it opens again':
      return { ...state, hindered: {} };
    case 'a person stops the canary':
      return state.at[place] === pullRequest
        ? { ...state, at: { ...state.at, [place]: null } }
        : state;
    case 'the server of the first dies':
      return state;
  }
};

type Step = 'the first' | 'the second' | Happens;

const oneAfterTheOther = (
  history: History,
  steps: readonly Step[],
): Outcome => {
  const [first, second] = history.approvals.map((each) => each.pullRequest);
  let state = begunWith(history);
  let toFirst: Answer = null;
  let toSecond: Answer = null;

  for (const step of steps) {
    if (step === 'the first') {
      [state, toFirst] = approving(state, first);
    } else if (step === 'the second') {
      [state, toSecond] = approving(state, second);
    } else {
      state = ending(state, step, first);
    }
  }

  return {
    answers: [toFirst, toSecond],
    at: state.at,
    started: state.started,
  };
};

interface Expected {
  // Once the first was answered before anything else came.
  readonly after: readonly Outcome[];
  // While it was not, though its canary ran.
  readonly ran: readonly Outcome[];
  // Before that: any of these.
  readonly during: readonly Outcome[];
}

const expectedOf = (history: History): Expected => {
  const { meanwhile } = history;
  const ordered = (...steps: readonly Step[]): Outcome =>
    oneAfterTheOther(history, steps);

  if (meanwhile === null) {
    const after = ordered('the first', 'the second');

    const during = [after, ordered('the second', 'the first')];

    return { after: [after], ran: during, during };
  }

  // The close comes when it came, however late it is heard: it ends the canary that ran by then, and none that started since.
  if (meanwhile === 'it closes and opens again') {
    const closing = [
      'a person closes the pull request',
      'it opens again',
    ] as const;
    const before = ordered('the first', ...closing, 'the second');
    const both = ordered('the first', 'the second', ...closing);
    const neither = [
      ordered(...closing, 'the first', 'the second'),
      ordered(...closing, 'the second', 'the first'),
    ];

    // Nobody had approved anything yet.
    if (history.turns[0] === 0) {
      return { after: neither, ran: neither, during: neither };
    }

    return {
      // The second finds the canary there until the close was heard.
      after:
        history.heard === TO_ITS_END
          ? [before]
          : history.heard === 0 && history.turns[1] === TO_ITS_END
            ? [both]
            : [before, both],
      ran: [before, both],
      during: [
        before,
        both,
        ...neither,
        ordered(closing[0], 'the first', closing[1], 'the second'),
      ],
    };
  }

  const after = ordered('the first', meanwhile, 'the second');

  // A server that dies answers nobody, whether or not its canary was kept.
  if (meanwhile === 'the server of the first dies') {
    const during = [
      { ...after, answers: [null, after.answers[1]] },
      ordered(meanwhile, 'the second'),
    ];

    return { after: [after], ran: during, during };
  }

  const during = orders(['the first', 'the second', meanwhile] as const)
    .filter((each) => each.length === 3)
    .map((each) => ordered(...each));

  return { after: [after], ran: during, during };
};

// All that may be seen of an outcome: one reason told to each who is refused.
const seenOf = ({ answers, at, started }: Outcome): readonly string[] => {
  const [toFirst, toSecond] = answers.map((each) => each ?? [null]);

  return toFirst.flatMap((one) =>
    toSecond.map((other) =>
      JSON.stringify({ answers: [one, other], at, started }),
    ),
  );
};

const upTo = (most: number): readonly number[] =>
  Array.from({ length: most }, (_, at) => at + 1);

// The turns that a start takes.
const STARTS = 22;

// The turns that the hearing of a close takes.
const HEARS = 5;

const PAIRS: readonly History['approvals'][] = [
  [
    { by: 'person', pullRequest: 'one' },
    { by: 'review', pullRequest: 'one' },
  ],
  [
    { by: 'person', pullRequest: 'one' },
    { by: 'spotlight', pullRequest: 'two' },
  ],
  [
    { by: 'review', pullRequest: 'one' },
    { by: 'person', pullRequest: 'three' },
  ],
];

const closings = (
  approvals: History['approvals'],
  room: number,
  first: number,
): readonly History[] =>
  [0, ...upTo(HEARS), TO_ITS_END].flatMap((heard) =>
    [1, 8, 16, TO_ITS_END].map((second) => ({
      approvals,
      turns: [first, second],
      room,
      meanwhile: 'it closes and opens again' as const,
      heard,
      left: 'nothing' as const,
    })),
  );

const HISTORIES: readonly History[] = PAIRS.flatMap((approvals) =>
  [1, 2].flatMap((room) => [
    ...closings(approvals, room, 0),
    ...upTo(STARTS).flatMap((first) => [
      ...upTo(STARTS).map((second) => ({
        approvals,
        turns: [first, second],
        room,
        meanwhile: null,
        heard: 0,
        left: 'nothing' as const,
      })),
      ...(
        [
          'a person closes the pull request',
          'the live config changes',
          'the line turns canaries off',
          'a person stops the canary',
          'the server of the first dies',
        ] as const
      ).map((meanwhile) => ({
        approvals,
        turns: [first, TO_ITS_END],
        room,
        meanwhile,
        heard: 0,
        left: 'nothing' as const,
      })),
      ...closings(approvals, room, first),
      ...(['a variant', 'a variant that ended'] as const).map((left) => ({
        approvals,
        turns: [first, TO_ITS_END],
        room,
        meanwhile: null,
        heard: 0,
        left,
      })),
    ]),
  ]),
);

const wordsOf = (stations: CanaryStations, place: number): string | null => {
  const said = stations.saidTo(place);

  if (said === null || typeof said === 'string') {
    return said;
  }
  if (said.outcome === 'started') {
    return 'started';
  }

  // The line refuses the variant itself when canaries were turned off a moment ago.
  return said.reason === 'variant-refused' && said.detail === 'canary-off'
    ? 'canary-off'
    : said.reason;
};

const run = async (
  { approvals, turns, room, meanwhile, heard, left }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const stations = new CanaryStations(room);
  const [first] = approvals;
  const goesOn = async (place: number, most: number) => {
    for (
      let turn = 0;
      turn < most && stations.saidTo(place) === null;
      turn += 1
    ) {
      await stations.goesOn(place, approvals[place]);
    }
  };
  const hears = async (most: number) => {
    for (let turn = 0; turn < most; turn += 1) {
      await stations.hearsClose();
    }
  };

  if (left !== 'nothing') {
    stations.leftBehind('A', left === 'a variant that ended');
  }

  await goesOn(0, turns[0]);
  if (stations.saidTo(0) === null) {
    observe(
      'order',
      stations.runningAt(STATIONS[first.pullRequest])?.pullRequestId.value ===
        first.pullRequest
        ? 'ran'
        : 'during',
    );
  } else {
    observe('order', 'after');
    await stations.delivers();
  }

  switch (meanwhile) {
    case 'a person closes the pull request':
      await stations.closes(first.pullRequest);
      break;
    case 'it closes and opens again':
      stations.closesUnheard(first.pullRequest);
      await hears(heard);
      stations.opensAgain(first.pullRequest);
      break;
    case 'the live config changes':
      await stations.liveChanges(STATIONS[first.pullRequest]);
      break;
    case 'the line turns canaries off':
      await stations.turnsCanariesOff();
      break;
    case 'a person stops the canary':
      await stations.stops(STATIONS[first.pullRequest]);
      break;
    case 'the server of the first dies':
      stations.dies(0);
      break;
    case null:
      break;
  }

  await goesOn(1, turns[1]);
  // While one stands in its transaction the other waits, so each goes on twice.
  await hears(TO_ITS_END);
  for (const place of [0, 1, 0]) {
    if (place === 1 || meanwhile !== 'the server of the first dies') {
      await goesOn(place, TO_ITS_END);
      await hears(TO_ITS_END);
    }
  }
  await stations.delivers();

  const at = (place: Place): string | null => {
    const canary = stations.runningAt(place);
    const variant = stations.variantAt(place);

    if (canary === null) {
      return variant === null ||
        (left === 'a variant that ended' && variant === 'canary_before')
        ? null
        : variant === 'canary_before'
          ? OLD
          : `the variant ${variant} without its canary`;
    }

    return canary.id.value === variant
      ? canary.pullRequestId.value
      : `the canary ${canary.id.value} without its variant`;
  };

  observe('said', {
    answers: [wordsOf(stations, 0), wordsOf(stations, 1)],
    at: { A: at('A'), B: at('B') },
    started: stations.started,
  });
};

oracleProperty({
  id: 'canary-starts',
  law: {
    statement:
      'However two starts of a canary overlap, what the station and the month hold, and what each of the two is told, is as if they had come one after the other. The same pull request approved twice gets one canary, and both get it. A station runs one canary at a time, and the month pays for no more than it has room for. A canary and its variant are there together or not at all, also when a server dies on the way. A pull request that closes and stays closed, a live config that changes, a line that turns canaries off and a person who stops the canary leave nothing running, whenever they come. However late a close is heard, it ends the canary that ran when the pull request closed, and none that was approved once it was open again.',
    authority:
      "start-canary.service.ts: 'A person and a review approving the same pull request at once start one canary.', 'The station's variant and the canary are saved together or not at all' and 'A canary starts when its ceiling fits what is left of the line's canary month'. canary.e2e-spec.ts: 'starts one canary when two ask for it at once, and gives both the same one'. conclude-canaries.service.ts: 'A pull request that merged or closed takes its canary with it.' station-variants.service.spec.ts: 'runs one variant per station at a time, and opens the same one twice as once' and 'takes the place of a variant that ended, its own included'.",
    limits:
      'Two starts, of which one overlaps the other once, or one start and one thing that happens meanwhile, with the second start after it. The events of a canary are delivered once both starts are done, so a station can still be held by a canary that is about to stop, and the second start is refused for it. Where several reasons to refuse hold, any of them may be told. A variant that an old crash left behind holds its station until its window ends: that is how it is today, not a rule. The first start may finish once the canary it would get was stopped. The database is one in memory, in which one transaction writes at a time; the locks of the real one are in canary.e2e-spec.ts. A second approval that comes before a late close is heard can still get the canary that is about to stop. A start under way while the pull request closes and opens again may come out as before, between or after the two. That Spotlight hears of the opening before the close, which is then no news, is not here. Reading a canary to its pass or failure is in canary-live-config, and what merges after it in canary-merges.',
  },
  owns: [
    'src/contexts/replays/application/services/start-canary.service.ts#StartCanary.start',
    'src/contexts/replays/application/services/conclude-canaries.service.ts#ConcludeCanaries.pullRequestClosed',
    'src/contexts/replays/domain/aggregates/canary.aggregate.ts#Canary.pullRequestClosed',
    'src/contexts/replays/application/services/read-canaries.service.ts#ReadCanaries.started',
    'src/contexts/lines/application/services/station-variants.service.ts#StationVariants.open',
  ],
  histories: HISTORIES,
  label: ({
    approvals: [first, second],
    turns,
    room,
    meanwhile,
    heard,
    left,
  }) =>
    `room for ${room}, ${left} left behind; a ${first.by} approves ${first.pullRequest}, for ${turns[0]} turns; ${meanwhile === null ? '' : `${meanwhile}${heard === 0 ? '' : `, its close heard for ${heard} turns before`}; `}a ${second.by} approves ${second.pullRequest}, for ${turns[1]} turns; both go on`,
  model: expectedOf,
  driver: noting(run),
  check: (_history, observations, expected): Verdict => {
    const said = seen(observations, 'said');
    const order = seen(observations, 'order');
    const allowed =
      expected[order === 'after' || order === 'ran' ? order : 'during'];

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      (allowed.flatMap(seenOf).includes(JSON.stringify(said))
        ? null
        : differs('said', 'as if one after the other', said, allowed)) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a start breaks',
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
