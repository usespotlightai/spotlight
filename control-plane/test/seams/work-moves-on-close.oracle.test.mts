// Where a task with three pull requests goes as they close. Each close arrives twice: as a happening that its line reacts
// to, and as the close itself, in any order. The last one closed decides, not the last one told.
//
//   docs merges, web merges, api closes last and the line keeps it here  // → stays, and a person is asked
//   api closes, docs merges, web merges last                             // → moved once, to where a merge leads
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ReactionFor } from '@work/domain/services/reaction-for';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, orders, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const CLOSED = Happening.of('github.pull_request.closed-unmerged');
const MERGED = Happening.of('github.pull_request.merged');

const stationAt = (
  key: string,
  position: number,
  kind: 'backlog' | 'work' | 'completed' = 'work',
) =>
  stationOf({
    id: StationId.of(key),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    harness: kind === 'work' ? HarnessId.of('dev') : undefined,
    kind,
  });

type Destination = 'backlog' | 'implementation' | 'code-review' | 'completed';

interface Rules {
  // Where the line leads a close without a merge, and a merge. Null: it has no rule for it.
  readonly closed: Destination | null;
  readonly merged: Destination | null;
}

const RULES = {
  'closes lead to Code Review': { closed: 'code-review', merged: 'completed' },
  'closes stay here': { closed: 'implementation', merged: 'completed' },
  'no rule for closes': { closed: null, merged: 'completed' },
  'closes complete': { closed: 'completed', merged: 'completed' },
  'no rule for merges': { closed: 'code-review', merged: null },
  'closes lead to Backlog': { closed: 'backlog', merged: 'completed' },
  'closes stay here, no rule for merges': {
    closed: 'implementation',
    merged: null,
  },
} as const satisfies Record<string, Rules>;

type Ruled = keyof typeof RULES;

const RULED = [
  'closes lead to Code Review',
  'closes stay here',
  'no rule for closes',
  'closes complete',
  'no rule for merges',
  'closes lead to Backlog',
  'closes stay here, no rule for merges',
] as const satisfies readonly Ruled[];

const lineWith = ({ closed, merged }: Rules): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationAt('backlog', 0, 'backlog'),
      stationAt('implementation', 1),
      stationAt('code-review', 2),
      stationAt('completed', 3, 'completed'),
    ],
    reactions: [
      { happening: CLOSED, to: closed },
      { happening: MERGED, to: merged },
    ].flatMap(({ happening, to }) =>
      to ? [Reaction.of({ happening, from: null, to: StationId.of(to) })] : [],
    ),
  });

const urlOf = (name: string): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/acme/${name}/pull/7`);

// Api closed without a merge, the others merged.
const NAMES = ['api', 'docs', 'web'] as const;

type Name = (typeof NAMES)[number];

const ARRIVALS = {
  'api happening': { kind: 'happening', name: 'api' },
  'docs happening': { kind: 'happening', name: 'docs' },
  'web happening': { kind: 'happening', name: 'web' },
  'api closed': { kind: 'closed', name: 'api' },
  'docs closed': { kind: 'closed', name: 'docs' },
  'web closed': { kind: 'closed', name: 'web' },
} as const;

type Arrival = keyof typeof ARRIVALS;

const ARRIVING = [
  'api happening',
  'docs happening',
  'web happening',
  'api closed',
  'docs closed',
  'web closed',
] as const satisfies readonly Arrival[];

interface History {
  readonly ruled: Ruled;
  readonly arrivals: readonly Arrival[];
}

const HISTORIES: readonly History[] = [
  // Any of them late, twice or never.
  ...sequences(ARRIVING, 4),
  ...orders(ARRIVING).filter((each) => each.length > 4),
].flatMap((arrivals) => RULED.map((ruled) => ({ ruled, arrivals })));

const historyOf = (ruled: Ruled, ...arrivals: readonly Arrival[]): number =>
  HISTORIES.findIndex(
    (each) => each.ruled === ruled && each.arrivals.join() === arrivals.join(),
  );

interface Message {
  readonly kind: 'happening' | 'closed' | 'reopened';
  readonly name: Name;
  readonly merges: boolean;
  readonly minute: number;
}

const owning = (line: LineMap, names: readonly Name[]): Task => {
  let ids = 0;

  return Task.rehydrate({
    ...Task.add({
      line,
      at: StationId.of('implementation'),
      title: TaskTitle.of('Retry uploads'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: () => {
        ids += 1;

        return `task_${ids}`;
      },
    }),
    ownedPullRequests: names.map((each) =>
      OwnedPullRequest.of(urlOf(each), NOW),
    ),
  });
};

const heardOf = (
  task: Task,
  line: LineMap,
  { kind, name, merges, minute }: Message,
): Task => {
  const url = urlOf(name);
  const at = new Date(NOW.getTime() + minute * 60_000);

  switch (kind) {
    case 'closed':
      return task.pullRequestClosed(
        url,
        at,
        { line, ranksAtHeldMove: [] },
        merges,
      );
    case 'reopened':
      return task.pullRequestReopened(url, at);
    case 'happening':
      return (
        task.reactTo(
          ReactionFor.happened({
            task,
            line,
            payload: {
              happening: merges ? MERGED : CLOSED,
              summary: `${name} closed.`,
              answers: false,
              state: 'raised',
              closedPullRequest: url,
              closedUnmerged: !merges,
              closedAt: at,
            },
            anchor: null,
          }),
          {
            at,
            voice: Voice.world(),
            fromOutside: false,
            attachments: [],
            ranksAtDestination: [],
            members: TeamMembers.of([]),
          },
        ) ?? task
      );
  }
};

oracleProperty({
  id: 'work-moves-on-close',
  law: {
    statement:
      'The close that settles the last pull request of a task decides where the task goes. A pull request is done with through its close, or through its happening where the line has a rule for it or it closed without a merge. While another is not, the task holds the move of the latest happening that leads elsewhere, and a close that keeps the task here drops that move. The last close is the one that came last, not the one told last. As its happening comes, or that of an earlier one after it, the task goes where the line leads the last close. The happening of an earlier close that comes before it moves the task only if the line leads both to the same station. Where the line keeps the task here for a close without a merge, or has no rule for one, a person is asked, and so where a close without a merge moves the task to Backlog. As a close comes before its happening, the held move is made if the line leads the last close to the same station, or has no rule for a merge. Otherwise it is dropped, and the happening decides. A merge the line has no rule for says nothing in its happening, so its close asks the person, where one is to be asked about a close told before. The note of a move names the happening that asked for it. A happening of a pull request heard before moves the task no further.',
    authority:
      "reaction-for.spec.ts, for two pull requests in some of the orders: 'moves on the later happening when both happenings come before both close events', 'drops the held move with the last close event when the line leads that close elsewhere, and its happening decides', 'asks a person when the last pull request closes unmerged and %s', 'moves once, for the last close, when its close event comes before both happenings', 'routes a repeated happening of a held close no further', 'moves once with three pull requests when a close event releases the hold before a late happening', 'lets the last close decide where closes %s, in whatever order they are told' and 'lets the last close decide although it is told first, where closes %s'. For the note: 'keeps the happening of a move it holds until the last pull request closes and the line makes it for that happening'.",
    limits:
      'No run works on the task, no person moves it, and nothing reopens: the next oracle and work-closes-during-a-run have reopens. The pull requests close in the order in which each is first heard of, never at the same time, and both messages say when. When the last close comes and its happening never does, the task stays and nobody is asked. A person who moves the task between the two messages of a close clears the hold, and the happening then acts from the new station: it can move the task again.',
  },
  owns: [
    'src/contexts/work/domain/services/reaction-for.ts#happened',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.releasedHeldMove',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.holdMoveUntilPullRequestsClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.movedOnClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.keepsUnsettledPullRequestBeside',
  ],
  histories: HISTORIES,
  label: ({ ruled, arrivals }) =>
    `${ruled}: ${arrivals.join('; ') || 'nothing'}`,
  resolve: (history) => history,
  model: ({ ruled, arrivals }) => {
    const rules: Rules = RULES[ruled];
    const been: Destination[] = ['implementation'];
    const done = new Set<Name>();
    const heard = new Set<Name>();
    const closedIn: Name[] = [];
    let held: { readonly to: Destination; readonly by: Name } | null = null;
    let asked = false;
    const because: { why: string; happening: string }[] = [];
    const leads = (name: Name) =>
      name === 'api' ? rules.closed : rules.merged;
    const goes = (to: Destination, by: Name, why = `${by} closed.`) => {
      if (been[been.length - 1] !== to) {
        been.push(to);
        because.push({
          why,
          happening: (by === 'api' ? CLOSED : MERGED).value,
        });
        asked = false;
      }
      // Each pull request that closed is done with, so what comes late of it moves nothing.
      for (const each of NAMES) {
        heard.add(each);
      }
    };

    for (const arrival of arrivals) {
      const { kind, name } = ARRIVALS[arrival];
      const merged = name !== 'api';
      const to = leads(name);
      const before = held;

      if (!closedIn.includes(name)) {
        closedIn.push(name);
      }

      // A merge with no rule for it says nothing, so the one before it decides.
      const last =
        [...closedIn]
          .reverse()
          .find((each) => each === 'api' || leads(each) !== null) ?? name;

      if (been.includes('completed')) {
        break;
      }
      if (kind === 'closed') {
        const settles = !done.has(name) && done.size === NAMES.length - 1;

        done.add(name);
        if (settles) {
          held = null;
          if (
            before &&
            (leads(last) === null ? last !== 'api' : leads(last) === before.to)
          ) {
            goes(before.to, before.by);
            asked = before.to === 'backlog';
          } else if (
            // Its happening will say nothing, and that of the last close said nothing yet.
            leads(name) === null &&
            leads('api') === 'implementation' &&
            heard.has('api')
          ) {
            asked = true;
          }
        }
        continue;
      }
      // With no rule for it, the happening of a merge says nothing. Any other counts once.
      if ((to === null && merged) || heard.has(name)) {
        continue;
      }

      const late = heard.has(last);

      heard.add(name);
      done.add(name);
      held = null;

      const settled = done.size === NAMES.length;

      if (settled && leads(last) !== to) {
        if (!late) {
          continue;
        }

        const lead = leads(last);

        if (lead === null || lead === 'implementation') {
          asked ||= last === 'api';
          for (const each of NAMES) {
            heard.add(each);
          }
        } else {
          goes(
            lead,
            last,
            `Pull request ${last}#7 was ${last === 'api' ? 'closed without being merged' : 'merged'}.`,
          );
          asked = lead === 'backlog';
        }
        continue;
      }
      if (to === null) {
        asked = true;
      } else if (!settled) {
        held = to === 'implementation' ? null : { to, by: name };
      } else if (to === 'implementation') {
        asked ||= !merged;
      } else {
        goes(to, name);
        asked = to === 'backlog';
      }
    }

    return { been, held: held?.to ?? null, asked, because };
  },
  driver: noting(({ ruled, arrivals }, observe) => {
    const line = lineWith(RULES[ruled]);
    let task = owning(line, NAMES);
    const been = [task.stationId.value];
    const closedIn: Name[] = [];

    for (const arrival of arrivals) {
      const { kind, name } = ARRIVALS[arrival];
      if (!closedIn.includes(name)) {
        closedIn.push(name);
      }
      task = heardOf(task, line, {
        kind,
        name,
        merges: name !== 'api',
        minute: closedIn.indexOf(name) + 1,
      });
      if (been[been.length - 1] !== task.stationId.value) {
        been.push(task.stationId.value);
      }
    }

    observe('moves', {
      been,
      held: task.moveHeldTo?.value ?? null,
      asked: task.awaitingReview,
      because: task.notes.flatMap(({ move }) =>
        move
          ? [{ why: move.why, happening: move.happening?.value ?? null }]
          : [],
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'moves',
      'the last pull request decides',
      seen(observations, 'moves'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'the last pull request decides',
      history: { enumerated: 1 },
      corrupt: saying('moves', 'nothing'),
    },
    {
      name: 'the held completion wins over the last close',
      law: 'the last pull request decides',
      history: {
        enumerated: historyOf(
          'closes stay here',
          'docs happening',
          'docs closed',
          'web closed',
          'api closed',
        ),
      },
      corrupt: saying('moves', {
        been: ['implementation', 'completed'],
        held: null,
        asked: false,
        because: [{ why: 'docs closed.', happening: MERGED.value }],
      }),
    },
  ],
});

// Api closes, reopens and closes again, for good or with a merge, and docs closes once in between. Every message comes
// once, but a pending turn holds the happenings back, or GitHub sends some out of order.
//
//   api closes; api reopens; the first close is told; api merges  // → completed
//   api merges; docs closes; both are recorded, then told         // → a person is asked

const CLOSES_LEAD = [
  'closes lead to Backlog',
  'closes stay here',
  'no rule for closes',
  'closes complete',
  'no rule for merges',
  'closes stay here, no rule for merges',
] as const satisfies readonly Ruled[];

const closeOf = (
  name: Name,
  minute: number,
  merges: boolean,
): readonly Message[] =>
  (['closed', 'happening'] as const).map((kind) => ({
    kind,
    name,
    merges,
    minute,
  }));

const byTime = (messages: readonly Message[]): readonly Message[] =>
  [...messages].sort((one, other) => one.minute - other.minute);

const reopening = (merges: boolean): readonly Message[] => [
  ...closeOf('api', 1, false),
  { kind: 'reopened', name: 'api', merges: false, minute: 2 },
  ...closeOf('api', 3, merges),
];

const EITHER = [false, true] as const;

const STORIES: readonly (readonly Message[])[] = EITHER.flatMap((merges) => [
  reopening(merges),
  ...EITHER.flatMap((docsMerges) => [
    ...[1, 2, 3].map((minute) => [
      ...closeOf('docs', minute, docsMerges),
      ...closeOf('api', 2, merges),
    ]),
    ...[0.5, 1.5, 2.5, 3, 4].map((minute) => [
      ...reopening(merges),
      ...closeOf('docs', minute, docsMerges),
    ]),
  ]),
]).map(byTime);

// Each order that swaps neighbours at most so many times.
const swapped = (
  messages: readonly Message[],
  swaps: number,
): readonly (readonly Message[])[] =>
  messages.length === 0
    ? [[]]
    : messages.flatMap((each, index) =>
        index > swaps
          ? []
          : swapped(
              messages.filter((_, at) => at !== index),
              swaps - index,
            ).map((rest) => [each, ...rest]),
      );

const interleaved = (
  one: readonly Message[],
  other: readonly Message[],
): readonly (readonly Message[])[] =>
  one.length === 0 || other.length === 0
    ? [[...one, ...other]]
    : [
        ...interleaved(one.slice(1), other).map((each) => [
          ...one.slice(0, 1),
          ...each,
        ]),
        ...interleaved(one, other.slice(1)).map((each) => [
          ...other.slice(0, 1),
          ...each,
        ]),
      ];

const saidOf = ({ kind, name, merges, minute }: Message): string => {
  switch (kind) {
    case 'reopened':
      return `${name} reopened at ${minute}`;
    case 'closed':
      return `${name} ${merges ? 'merged' : 'closed'} at ${minute}`;
    case 'happening':
      return `told that ${name} ${merges ? 'merged' : 'closed'} at ${minute}`;
  }
};

const HEARD = [
  ...new Map(
    STORIES.flatMap((story) => [
      ...swapped(story, story.length > 5 ? 5 : 10),
      ...interleaved(
        story.filter(({ kind }) => kind !== 'happening'),
        story.filter(({ kind }) => kind === 'happening'),
      ),
    ]).map((each) => [each.map(saidOf).join('; '), each]),
  ).values(),
].flatMap((messages) =>
  CLOSES_LEAD.filter(
    (ruled) =>
      RULES[ruled].merged !== null ||
      messages.every(({ kind }) => kind !== 'reopened'),
  ).map((ruled) => ({ ruled, messages })),
);

// What is known of a pull request after some of the messages: a merge is the end of it, else what came last.
const knownOf = (heard: readonly Message[], name: Name): Message | null =>
  heard
    .filter((each) => each.name === name)
    .reduce<Message | null>(
      (last, each) =>
        !last || each.merges || (!last.merges && each.minute > last.minute)
          ? each
          : last,
      null,
    );

const lastClosed = (
  heard: readonly Message[],
  names: readonly Name[],
): Message | null => {
  const closes = names.flatMap((name) => {
    const known = knownOf(heard, name);

    return known && known.kind !== 'reopened' ? [known] : [];
  });

  // Of two at the same minute, the one that did not merge.
  return closes.length < names.length
    ? null
    : ([...closes].sort(
        (one, other) =>
          other.minute - one.minute ||
          Number(one.merges) - Number(other.merges),
      )[0] ?? null);
};

const namesIn = (messages: readonly Message[]): readonly Name[] =>
  NAMES.filter((name) => messages.some((each) => each.name === name));

// How many messages come before the first after which no pull request is known to be open.
const whileOpen = (messages: readonly Message[]): number =>
  messages.findIndex(
    (_, index) =>
      lastClosed(messages.slice(0, index + 1), namesIn(messages)) !== null,
  );

const theSame = (one: Message, other: Message): boolean =>
  one.name === other.name && one.minute === other.minute;

oracleProperty({
  id: 'work-last-close-decides',
  law: {
    statement:
      'Once all messages came, in whatever order, the task is where the line leads the pull request that closed last, and a person is asked, once, if that one closed without a merge and leaves the task where it was or sends it to Backlog. A merge that the line has no rule for says nothing: then the last of the others decides, and without one the task stays and nobody is asked. A happening of a close from before a reopen that is known says nothing. A task that completed stays so: it completes as soon as no pull request is known to be open, and the last close known is a merge and was told. As long as one is known to be open, or nothing is known of it, the task stays and nobody is asked, unless the line has no rule for a close.',
    authority:
      "reaction-for.spec.ts: 'completes the task when a pull request merges that reopened before its close was told', 'completes the task when a merge is told before the reopen, or without one', 'lets the last close decide where closes %s, in whatever order they are told', 'lets the last close decide although it is told first, where closes %s', 'asks once about the last close, in every order, where an earlier one %s', 'takes the close without a merge for the last one when both have the same time' and 'keeps what a second close said when the reopen before it is recorded late'.",
    limits:
      'One pull request that reopens once, and at most one other, which closes once. Stories of up to five messages come in every order; one of seven in each order of at most five swaps of neighbours, and with its happenings held back for any time. Every message comes, once, and says when. A line with no rule for merges has only the stories without a reopen. No run works on the task, and nobody else moves it. Which notes the task keeps is not checked, but for the questions.',
  },
  owns: [
    'src/contexts/work/domain/services/reaction-for.ts#happened',
    'src/contexts/work/domain/services/reaction-for.ts#decidedBy',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.laterCloseThatDecides',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.lastCloseThatDecides',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.askedAboutToldClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestReopened',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.hasRouted',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.leftBehind',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.lastClose',
  ],
  histories: HEARD,
  label: ({ ruled, messages }) =>
    `${ruled}: ${messages.map(saidOf).join('; ')}`,
  model: ({ ruled, messages }) => {
    const rules: Rules = RULES[ruled];
    const names = namesIn(messages);
    const known = messages.map((_, index) => {
      const heard = messages.slice(0, index + 1);

      return { heard, last: lastClosed(heard, names) };
    });
    const completes = known.some(
      ({ heard, last }) =>
        last?.merges === true &&
        heard.some((each) => each.kind === 'happening' && theSame(each, last)),
    );
    const decides =
      rules.merged !== null ||
      messages.some(({ kind, merges }) => kind === 'closed' && !merges);
    const station =
      completes && rules.merged !== null
        ? 'completed'
        : decides
          ? (rules.closed ?? 'implementation')
          : 'implementation';

    return {
      station,
      questions:
        station === 'completed'
          ? null
          : decides && station !== 'code-review'
            ? 1
            : 0,
      asked:
        station === 'completed' ? null : decides && station !== 'code-review',
    };
  },
  driver: noting(({ ruled, messages }, observe) => {
    const line = lineWith(RULES[ruled]);
    let task = owning(line, namesIn(messages));
    const acted: boolean[] = [];

    for (const message of messages) {
      task = Task.rehydrate({ ...heardOf(task, line, message) });
      acted.push(
        task.awaitingReview || task.stationId.value !== 'implementation',
      );
    }

    observe(
      'acts while one is open',
      RULES[ruled].closed !== null &&
        acted.slice(0, whileOpen(messages)).includes(true),
    );
    observe('end', {
      station: task.stationId.value,
      questions:
        task.stationId.value === 'completed'
          ? null
          : task.notes.filter((each) => each.kind === 'asked').length,
      asked: task.stationId.value === 'completed' ? null : task.awaitingReview,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'end',
      'the last close decides',
      seen(observations, 'end'),
      expected,
    ) ??
    differs(
      'acts while one is open',
      'nothing happens while one is open',
      seen(observations, 'acts while one is open'),
      false,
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
      name: 'the task stays and nobody is asked',
      law: 'the last close decides',
      history: { enumerated: 0 },
      corrupt: saying('end', {
        station: 'implementation',
        questions: 0,
        asked: false,
      }),
    },
    {
      name: 'the task moves while a pull request is open',
      law: 'nothing happens while one is open',
      history: {
        enumerated: HEARD.findIndex(
          ({ ruled, messages }) =>
            ruled === 'closes stay here' && messages.length === 7,
        ),
      },
      corrupt: saying('acts while one is open', true),
    },
  ],
});
