// What the inbox shows of a task on which several things wait: one item, that counts, previews, opens and closes as a whole.
//
//   an unread question, then an unread alert          // → 2 new, previews the question, opens on it
//   a read question, then two unread proposals        // → 2 new, previews the proposals, opens on the question
//   a question that its run works on, all read        // → Running, previews nothing
//   a closed question that nobody read                // → still under Open
//   memories that a person closed, then settled alerts // → Resolved; reopening brings back the memories alone
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { InboxRunSummary } from '@work/application/ports/inbox-reader.port';
import {
  groupOf,
  type PartItem,
  type Piece,
} from '@work/application/read-models/task-inbox-item';
import { TaskInbox } from '@work/domain/services/task-inbox';

import { noting, saying, seen, sequences } from './histories';
import {
  type PartFacts,
  type PartKind,
  type ShownItem,
  shownOf,
} from './inbox-items';

const START = Date.UTC(2026, 10, 27, 9);

const STATES = [
  'unread',
  'read',
  'worked on',
  'closed unread',
  'closed by a person',
  'settled',
  "somebody else's",
] as const;

type State = (typeof STATES)[number];

interface Shape {
  readonly kind: PartKind;
  readonly state: State;
}

const CONVERSATIONS: readonly PartKind[] = ['question', 'failure'];

const isConversation = ({ kind }: Shape): boolean =>
  CONVERSATIONS.includes(kind);

const SHAPES: readonly Shape[] = [
  ...CONVERSATIONS.flatMap((kind) => STATES.map((state) => ({ kind, state }))),
  // No run works on a request, and a closed one is unread for nobody.
  ...(['memories', 'proposals', 'alert'] as const).flatMap((kind) =>
    STATES.filter(
      (state) => state !== 'worked on' && state !== 'closed unread',
    ).map((state) => ({ kind, state })),
  ),
];

const OPEN: readonly State[] = [
  'unread',
  'read',
  'worked on',
  "somebody else's",
];

interface History {
  // In the order in which they arrived.
  readonly shapes: readonly Shape[];
  readonly isRunning: boolean;
  readonly follows: boolean;
}

// A task has one open conversation at most, and no other one comes after it.
const isPossible = (shapes: readonly Shape[]): boolean => {
  const conversations = shapes.filter(isConversation);

  return conversations.every(
    ({ state }, index) =>
      !OPEN.includes(state) || index === conversations.length - 1,
  );
};

const HISTORIES: readonly History[] = [
  ...sequences(SHAPES, 3)
    .filter(isPossible)
    .map((shapes) => ({ shapes, isRunning: false, follows: false })),
  ...sequences(SHAPES, 2)
    .filter(isPossible)
    .flatMap((shapes): History[] => [
      ...(shapes.some(
        (each) => isConversation(each) && OPEN.includes(each.state),
      )
        ? []
        : [{ shapes, isRunning: true, follows: false }]),
      // Who follows a task gets no unread question of it.
      ...(shapes.some(
        (each) => isConversation(each) && each.state === "somebody else's",
      )
        ? [{ shapes, isRunning: false, follows: true }]
        : []),
    ]),
];

const minute = (at: number): number => START + at * 60_000;

// They arrive ten minutes apart. The later one arrived, the longer ago its first note that nobody read, and the sooner it was last touched.
const factsOf = ({ kind, state }: Shape, place: number): PartFacts => {
  const arrivedAt = minute(100 + place * 10);
  const unread = state === 'unread' || state === 'closed unread';
  const open = OPEN.includes(state);
  const interactedAt = arrivedAt + (3 - place) * 12 * 60_000;

  return {
    id: `part_${place}`,
    kind,
    open,
    isWorkedOn: state === 'worked on',
    unread,
    asks: kind === 'proposals' ? 2 + place : 1,
    unreadSince: unread
      ? CONVERSATIONS.includes(kind)
        ? minute(90 - place * 15)
        : arrivedAt
      : null,
    arrivedAt,
    interactedAt,
    resolvedAt: open ? null : interactedAt,
    isTheirs: state !== "somebody else's",
    comesBack: state === 'closed by a person' || state === 'closed unread',
  };
};

const STATION = { name: 'Triage', color: '#edc12b', position: 1 };

const pieceOf = (facts: PartFacts, follows: boolean): Piece => {
  const isTalk = CONVERSATIONS.includes(facts.kind);
  const item: PartItem = {
    kind: 'task',
    id: facts.id,
    taskId: 'task_1',
    teamId: 'team_1',
    title: 'Fix the queue',
    description: null,
    attachments: [],
    station: 'Triage',
    stationColor: '#edc12b',
    stationPosition: 1,
    stationCount: 3,
    originStation: STATION,
    currentStation: { ...STATION, latestRunId: null },
    createdAt: new Date(START),
    askedAt: new Date(facts.interactedAt),
    resolved: !facts.open,
    section: 'open',
    standing: follows ? 'following' : 'assignee',
    waiting: null,
    answerable: isTalk && facts.open && facts.isTheirs,
    resolvable: facts.open && facts.isTheirs,
    reopenable: facts.comesBack,
    progress: facts.isWorkedOn ? 'in-progress' : null,
    runId: facts.isWorkedOn ? 'run_1' : null,
    stoppableByYou: false,
    unread: facts.unread,
    failure: null,
    lastNote: null,
  };

  return {
    item,
    part: {
      id: facts.id,
      kind: facts.kind,
      form: null,
      about: null,
      open: facts.open,
      waits: facts.open && !facts.isWorkedOn,
      waitsForViewer: facts.open && !facts.isWorkedOn,
      seenByViewer: !facts.unread,
      openedAt: null,
      unread: facts.unread,
      asks: facts.asks,
      unreadSince:
        facts.unreadSince === null ? null : new Date(facts.unreadSince),
      arrivedAt: new Date(facts.arrivedAt),
      toldAt: new Date(facts.arrivedAt),
      interactedAt: new Date(facts.interactedAt),
      resolvedAt: facts.resolvedAt === null ? null : new Date(facts.resolvedAt),
      // Also said of what is closed, which nobody can resolve again.
      resolvable: facts.isTheirs,
      reopenable: facts.comesBack,
      standsIn: false,
    },
    firstUnreadAt: null,
    resolutionKey:
      facts.resolvedAt === null
        ? null
        : new Date(facts.resolvedAt).toISOString(),
  };
};

const RUN: InboxRunSummary = {
  kind: 'run',
  id: 'run_2',
  taskId: 'task_1',
  teamId: 'team_1',
  title: 'Fix the queue',
  station: 'Triage',
  stationColor: '#edc12b',
  stationPosition: 1,
  stationCount: 3,
  progress: 'in-progress',
  waiting: null,
  askedAt: new Date(START),
  unread: false,
  unreadCount: 0,
  resolved: false,
  section: 'running',
  standing: 'assignee',
  reopenable: false,
  stoppableByYou: true,
};

const shown = (
  { isRunning, follows }: History,
  facts: readonly PartFacts[],
): ShownItem | null => {
  const group = groupOf({
    pieces: facts.map((each) => pieceOf(each, follows)),
    run: isRunning ? RUN : null,
    newestAt: null,
  });

  if (!group) {
    return null;
  }

  const { item } = group;

  return {
    unreadCount: item.unreadCount,
    resolved: item.resolved,
    listedAsOpen: group.listedAsOpen,
    section: item.section,
    latest: item.latest,
    opensOn: item.conversationId,
    firstUnread: item.firstUnread?.partId ?? null,
    parts: item.parts.map((each) => each.id),
    resolves: item.parts
      .filter((each) => each.resolvable)
      .map((each) => each.id),
    reopens: item.parts
      .filter((each) => each.reopenable)
      .map((each) => each.id),
    arrivedAt: group.arrivedAt.getTime(),
    interactedAt: group.interactedAt.getTime(),
    resolvedAt:
      group.resolutionKey === null
        ? null
        : new Date(group.resolutionKey).getTime(),
  };
};

const flagsOf = (item: ReturnType<typeof groupOf>) =>
  item && {
    id: item.item.id,
    unread: item.item.unread,
    resolvable: item.item.resolvable,
    reopenable: item.item.reopenable,
    askedAt: item.item.askedAt.getTime(),
  };

oracleProperty({
  id: 'work-inbox-task-items',
  law: {
    statement:
      'Everything that waits on a task is one inbox item, in whatever order its parts are read. It counts the questions that nobody read, and is new while there is one. It is resolved once nothing on it is open, and stays under Open while something is open or unread, so also for a closed conversation that was not read. It previews what is new, or else what still waits on a person: the newest question or failure before anything else, since these stop the line, and how many questions of that kind there are. It opens on the open conversation, else on the newest one, and at the part that waited unread the longest, but not at an older conversation, which it does not show. Resolving the item closes what is open and theirs to resolve. Reopening it brings back what a person closed, not what was settled, and nothing while something is open.',
    authority:
      "The comments of task-inbox.ts and its spec: 'counts three station alerts and a station question on one task as four unread', 'keeps a task listed while a closed conversation on it is still unread', 'previews a station question before newer station alerts, since it blocks the line', 'previews what still waits once everything is read, not a conversation whose run works on the answer', 'opens on the newest conversation when none is open', 'opens on a conversation whose first unread ask came before a station alert, though it asked again since', 'reopens what a person resolved, not what was answered where it was asked' and 'reopens nothing while something is still open'; task-inbox-item.spec.ts: 'does not open on an older conversation that it does not show' and 'files a task the viewer follows under Following only while nothing on it is new for them'.",
    limits:
      'Up to three parts of a task, that arrive ten minutes apart; two that arrive at the same moment, as a question and a request at one instant, are not here: which of them comes first is then the order in which they are read. An open conversation is always the newest one, as on a real task. What makes a part unread, open or somebody’s to resolve is given: inbox-readings.e2e-spec.mts holds what the reader takes from the database. Station, texts, attachments and the reason that a run waits are in the unit tests. A link that names an older conversation is in task-inbox-item.spec.ts.',
  },
  owns: [
    'src/contexts/work/domain/services/task-inbox.ts#TaskInbox.standingOf',
    'src/contexts/work/domain/services/task-inbox.ts#TaskInbox.anchorOf',
    'src/contexts/work/domain/services/task-inbox.ts#TaskInbox.firstUnread',
    'src/contexts/work/domain/services/task-inbox.ts#TaskInbox.toResolve',
    'src/contexts/work/domain/services/task-inbox.ts#TaskInbox.toReopen',
    'src/contexts/work/application/read-models/task-inbox-item.ts#groupOf',
    'src/contexts/work/application/read-models/inbox-section.ts#inboxSectionOf',
  ],
  histories: HISTORIES,
  label: ({ shapes, isRunning, follows }) =>
    [
      shapes.map(({ kind, state }) => `${kind} ${state}`).join('; ') ||
        'nothing on it',
      ...(isRunning ? ['a run works on the task'] : []),
      ...(follows ? ['the viewer follows it'] : []),
    ].join('; '),
  model: ({ shapes, isRunning, follows }) =>
    shownOf(shapes.map(factsOf), { isRunning, follows }),
  driver: noting((history, observe) => {
    const facts = history.shapes.map(factsOf);
    const item = shown(history, facts);

    observe('item', item);
    observe('reversed', shown(history, [...facts].reverse()));
    observe(
      'resolvedAt',
      TaskInbox.standingOf(
        facts.map((each) => pieceOf(each, history.follows).part),
      )?.resolvedAt?.getTime() ?? null,
    );
    observe(
      'flags',
      flagsOf(
        groupOf({
          pieces: facts.map((each) => pieceOf(each, history.follows)),
          run: history.isRunning ? RUN : null,
          newestAt: null,
        }),
      ),
    );
  }),
  check: (_history, observations, expected: ShownItem | null): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'item',
      'what the item says of its parts',
      seen(observations, 'item'),
      expected,
    ) ??
    differs(
      'reversed',
      'the same in another order',
      seen(observations, 'reversed'),
      expected,
    ) ??
    differs(
      'resolvedAt',
      'when the item was resolved',
      seen(observations, 'resolvedAt'),
      expected?.resolvedAt ?? null,
    ) ??
    differs(
      'flags',
      'what the item says of itself',
      seen(observations, 'flags'),
      expected && {
        id: 'task_1',
        unread: expected.unreadCount > 0,
        resolvable: expected.resolves.length > 0,
        reopenable: expected.reopens.length > 0,
        askedAt: expected.interactedAt,
      },
    ) ??
    pass,
  calibrations: [
    {
      name: 'a closed conversation that nobody read leaves Open',
      law: 'what the item says of its parts',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ shapes }) =>
            shapes.length === 1 &&
            shapes[0]?.kind === 'question' &&
            shapes[0].state === 'closed unread',
        ),
      },
      corrupt: (trace) =>
        trace.map((each) =>
          each.checkpoint === 'item'
            ? {
                ...each,
                value: Object.assign({}, each.value, { listedAsOpen: false }),
              }
            : each,
        ),
    },
    {
      name: 'an item without parts is shown',
      law: 'what the item says of itself',
      history: { enumerated: 0 },
      corrupt: saying('flags', { id: 'task_1' }),
    },
  ],
});
