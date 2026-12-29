// What each person finds in their inbox, read from the database, for every way that a task can come to stand.
//
//   a run asks, maya gets it, ola writes in      // → maya has it, unread; ola follows it; leon has nothing
//   a run asks, leon resolves it, memories come  // → leon has one item with both, unread for the memories
//   the task is deleted                          // → nobody has it
//
// Not here: a task on hold, a move that waits, a run that was stopped or suspended, a question about a task
// that was completed and opened again, what else an opened item shows than its notes, texts and stations, and more things closed at one instant than a page reads, where the pages stop.
//
// A conversation is shown as what was asked last in it, a question or a failure. A failure that is told while it waits counts too.
// An answer reads every question before it, whoever gave it. A question that was closed without an answer stays unread. Which questions are read,
// and by whom, comes from the task here; test/seams/work-questions-read.oracle.test.mts works it out from the steps.
//
// As it is today, which nothing else says: who has a task finds its memories and proposals also once they no longer see its team.
//
// The expected inbox comes from plain facts of each task, chat and notice and from the rules in test/seams/inbox-items.ts, never from the reader.
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  InboxEntrySummary,
  InboxScope,
} from '@work/application/ports/inbox-reader.port';
import { LINE, PEOPLE } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleInboxRequestRepository } from '@work/infrastructure/persistence/drizzle/repositories/inbox-request.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type PartFacts, type ShownItem, shownOf } from './seams/inbox-items';
import { openDatabase, type TestDatabase } from './support/database';
import {
  factsOf,
  KIM,
  inboxHistories,
  inboxStateAfter,
  type InboxStep,
  type NoteFacts,
  storePlaces,
  storeResolvedAt,
  type TaskFacts,
  toldBy,
  type Told,
} from './support/inbox-histories';
import { runReadModelIn } from './support/run-facts';
import * as schema from './support/schema';

const START = Date.UTC(2026, 10, 20, 9);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const WORKSPACE = 'ws_1';
const TEAM = 'team_1';
const OTHER_TEAM = 'team_2';

interface Viewer {
  readonly person: string;
  readonly workspace: string;
  readonly sees: readonly string[];
  readonly actsOn: readonly string[];
  readonly joined: readonly string[];
  readonly isAdmin: boolean;
  // Who can act on the team of the tasks. Nobody on them has another team.
  readonly actors: readonly string[];
}

const ACTORS = [
  PEOPLE.leon.value,
  PEOPLE.maya.value,
  PEOPLE.ola.value,
  'user_ada',
];

const without = (person: string): readonly string[] =>
  ACTORS.filter((each) => each !== person);

const member = (person: string): Viewer => ({
  person,
  workspace: WORKSPACE,
  sees: [TEAM, OTHER_TEAM],
  actsOn: [TEAM],
  joined: [TEAM],
  isAdmin: false,
  actors: ACTORS,
});

const VIEWERS: Readonly<Record<string, Viewer>> = {
  'leon, who had each task first': member(PEOPLE.leon.value),
  'maya, who is asked by name': member(PEOPLE.maya.value),
  'ola, an admin who is not on the team': {
    ...member(PEOPLE.ola.value),
    actsOn: [TEAM, OTHER_TEAM],
    joined: [],
    isAdmin: true,
  },
  'ada, who is on the team and did nothing': member('user_ada'),
  'nora, who only sees the team': {
    ...member('user_nora'),
    actsOn: [],
    joined: [],
  },
  'kim, who only sees the team and wrote with ola': {
    ...member(KIM.value),
    actsOn: [],
    joined: [],
  },
  'ola, once no admin any more': {
    ...member(PEOPLE.ola.value),
    actsOn: [],
    joined: [],
    actors: without(PEOPLE.ola.value),
  },
  'leon, who had each task first, once no admin any more': {
    ...member(PEOPLE.leon.value),
    actsOn: [],
    joined: [],
    actors: without(PEOPLE.leon.value),
  },
  'ada, while leon is suspended': {
    ...member('user_ada'),
    actors: without(PEOPLE.leon.value),
  },
  'maya, while leon is suspended': {
    ...member(PEOPLE.maya.value),
    actors: without(PEOPLE.leon.value),
  },
  'ola, an admin who is not on the team, while leon is suspended': {
    ...member(PEOPLE.ola.value),
    actsOn: [TEAM, OTHER_TEAM],
    joined: [],
    isAdmin: true,
    actors: without(PEOPLE.leon.value),
  },
  'nora, who only sees the team, while leon is suspended': {
    ...member('user_nora'),
    actsOn: [],
    joined: [],
    actors: without(PEOPLE.leon.value),
  },
  'leon, while maya is suspended': {
    ...member(PEOPLE.leon.value),
    actors: without(PEOPLE.maya.value),
  },
  'maya, on another team now': {
    ...member(PEOPLE.maya.value),
    actsOn: [OTHER_TEAM],
    joined: [OTHER_TEAM],
    actors: without(PEOPLE.maya.value),
  },
  'leon, once the team is gone': {
    ...member(PEOPLE.leon.value),
    sees: [OTHER_TEAM],
    actsOn: [],
    joined: [],
    actors: [],
  },
  'leon, in another workspace': {
    ...member(PEOPLE.leon.value),
    workspace: 'ws_2',
  },
};

const scopeOf = (viewer: Viewer): InboxScope => ({
  workspaceId: viewer.workspace,
  viewer: UserId.of(viewer.person),
  teamsSeen: new Set(viewer.sees),
  teamsActedOn: new Set(viewer.actsOn),
  teamsJoined: new Map(viewer.joined.map((each) => [each, new Date(0)])),
  isAdmin: viewer.isAdmin,
  teamActors: new Map([
    [TEAM, TeamActors.of(viewer.actors.map((each) => UserId.of(each)))],
    [OTHER_TEAM, TeamActors.of([PEOPLE.ola])],
  ]),
});

// What a list shows of one entry.
interface Shown {
  readonly id: string;
  readonly kind: string;
  readonly section: string;
  readonly isResolved: boolean;
  readonly unreadCount: number;
  readonly latest: string | null;
  readonly opensOn: string | null;
  readonly firstUnread: string | null;
  readonly parts: string;
  readonly resolves: string;
  readonly reopens: string;
  // The parts that somebody still has to answer, where the viewer is one of those they ask.
  readonly waiting: string;
  // When there was last something to tell of each of them: when it asked, or when it failed since.
  readonly told: string;
  // Those of them that the viewer has opened, where that is known.
  readonly seen: string;
  readonly mayAnswer: boolean;
  readonly mayStop: boolean;
}

interface Expected {
  readonly shown: Shown;
  readonly isOpenlyListed: boolean;
  readonly rankedAt: number;
  readonly resolvedAt: number | null;
}

const plain = (
  shown: Pick<Shown, 'id' | 'kind' | 'section' | 'isResolved' | 'unreadCount'>,
): Shown => ({
  latest: null,
  opensOn: null,
  firstUnread: null,
  parts: '',
  resolves: '',
  reopens: '',
  waiting: '',
  told: '',
  seen: '',
  mayAnswer: false,
  mayStop: false,
  ...shown,
});

const shownBy = (entry: InboxEntrySummary): Shown => ({
  ...plain({
    id: entry.kind === 'run' ? entry.taskId : entry.id,
    kind: entry.kind,
    section: entry.section,
    isResolved: entry.resolved,
    unreadCount: entry.unreadCount,
  }),
  ...(entry.kind === 'run' ? { mayStop: entry.stoppableByYou } : {}),
  ...(entry.kind === 'notice'
    ? {
        resolves: entry.resolvable ? entry.id : '',
        reopens: entry.reopenable ? entry.id : '',
      }
    : {}),
  ...(entry.kind === 'task'
    ? {
        mayAnswer: entry.answerable,
        mayStop: entry.stoppableByYou,
        latest: entry.latest && `${entry.latest.count} ${entry.latest.kind}`,
        opensOn: entry.conversationId,
        firstUnread: entry.firstUnread?.partId ?? null,
        parts: entry.parts.map(({ id }) => id).join(),
        waiting: entry.parts
          .filter(({ waitsForViewer }) => waitsForViewer)
          .map(({ id }) => id)
          .sort()
          .join(),
        told: entry.parts
          .filter(({ waitsForViewer }) => waitsForViewer)
          .map(({ id, toldAt }) => `${id} ${toldAt.getTime()}`)
          .sort()
          .join(),
        seen: entry.parts
          .filter(
            ({ waitsForViewer, seenByViewer }) =>
              waitsForViewer && seenByViewer,
          )
          .map(({ id }) => id)
          .sort()
          .join(),
        resolves: entry.parts
          .filter(({ resolvable }) => resolvable)
          .map(({ id }) => id)
          .sort()
          .join(),
        reopens: entry.parts
          .filter(({ reopenable }) => reopenable)
          .map(({ id }) => id)
          .sort()
          .join(),
      }
    : {}),
});

interface Conversation {
  readonly from: number;
  readonly to: number | null;
  readonly notes: readonly NoteFacts[];
}

// What a person was asked, up to where the line went on; opened again, it is the same conversation.
const conversationsIn = (
  notes: readonly NoteFacts[],
): readonly Conversation[] => {
  const found: { from: number; to: number | null }[] = [];

  notes.forEach(({ kind }, at) => {
    const last = itemAt(found, found.length - 1);
    const isOpen = last?.to === null;

    if (kind === 'asked' && !isOpen) {
      found.push({ from: at, to: null });
    } else if (kind === 'passed' && last && isOpen) {
      last.to = at;
    } else if (kind === 'reopened' && last && !isOpen) {
      last.to = null;
    }
  });

  return found.map(({ from, to }) => ({
    from,
    to,
    notes: notes.slice(from, to === null ? undefined : to + 1),
  }));
};

const newestAsk = ({ notes }: Conversation): NoteFacts | null => {
  const asks = notes.filter(({ kind }) => kind === 'asked');

  return itemAt(asks, asks.length - 1) ?? null;
};

const waitsOnAPerson = (notes: readonly NoteFacts[]): boolean => {
  let waits = false;

  for (const { kind } of notes) {
    if (kind === 'asked' || kind === 'reopened') {
      waits = true;
    } else if (kind === 'answered' || kind === 'passed') {
      waits = false;
    }
  }

  return waits;
};

// By what the run did last while it was open, not by the order of its notes. While something waits, a run that asks on asks nothing new.
const isAboutAFailure = (
  { notes, to }: Conversation,
  told: readonly Told[],
): boolean => {
  const begun = itemAt(notes, 0)?.at ?? 0;
  const ended =
    to === null ? Infinity : (itemAt(notes, notes.length - 1)?.at ?? 0);
  const during = told.filter(
    ({ at, what }) =>
      at >= begun &&
      at <= ended &&
      (what === 'failure' ||
        !waitsOnAPerson(notes.filter((note) => note.at < at))),
  );

  return itemAt(during, during.length - 1)?.what === 'failure';
};

interface Place {
  readonly workspace: string;
  readonly team: string;
}

type PlacedTask = TaskFacts & Place & { readonly told: readonly Told[] };

type Standing = 'assignee' | 'team' | 'asked' | 'following';

// Who has the task, if they can act on its team now. Otherwise it is as if nobody had it.
const whoCounts = (task: PlacedTask, viewer: Viewer): string | null => {
  const actors = task.team === TEAM ? viewer.actors : [PEOPLE.ola.value];

  return actors.find((each) => each === task.assignee) ?? null;
};

const standingOf = (task: PlacedTask, viewer: Viewer): Standing | null => {
  if (!viewer.sees.includes(task.team)) {
    return null;
  }

  const assignee = whoCounts(task, viewer);

  if (assignee === viewer.person) {
    return 'assignee';
  }

  if (assignee === null && viewer.joined.includes(task.team)) {
    return 'team';
  }

  const open = conversationsIn(task.notes).find(({ to }) => to === null);

  if (open && newestAsk(open)?.asksOf === viewer.person) {
    return 'asked';
  }

  return assignee !== null &&
    task.notes.some(({ by }) => by.includes(viewer.person))
    ? 'following'
    : null;
};

const conversationPartsOf = (
  task: PlacedTask,
  viewer: Viewer,
  standing: Standing | null,
): readonly PartFacts[] => {
  if (standing === null) {
    return [];
  }

  const all = conversationsIn(task.notes);
  const acts = viewer.actsOn.includes(task.team);

  return all.map((each) => {
    const open = each.to === null;
    const closing = itemAt(each.notes, each.notes.length - 1);
    const unread = each.notes.filter(
      ({ kind, isRead }, place) =>
        kind === 'asked' &&
        !isRead &&
        !each.notes.slice(place).some((later) => later.kind === 'answered'),
    );
    const last = open ? itemAt(task.notes, task.notes.length - 1) : closing;

    return {
      id: `${task.id}:${each.from}`,
      kind: isAboutAFailure(each, task.told) ? 'failure' : 'question',
      open,
      isWorkedOn: open && task.run !== null && !waitsOnAPerson(each.notes),
      unread: unread.length > 0 && !task.isFinished && standing !== 'following',
      asks: 1,
      unreadSince: itemAt(unread, 0)?.at ?? null,
      arrivedAt: newestAsk(each)?.at ?? 0,
      interactedAt: last?.at ?? 0,
      resolvedAt: open ? null : (closing?.at ?? null),
      isTheirs:
        open && acts && (standing === 'assignee' || standing === 'team'),
      comesBack:
        !open &&
        acts &&
        standing !== 'following' &&
        each === itemAt(all, all.length - 1) &&
        closing?.isResolving === true &&
        closing.by.length > 0,
    };
  });
};

// What the item of the task has of them. The others open only by a link that names them.
const isOnItem = (
  { open }: PartFacts,
  task: PlacedTask,
  standing: Standing | null,
): boolean => (open ? !task.isFinished : standing === 'assignee');

const PART_OF = {
  memories: 'memories',
  'task-proposals': 'proposals',
  alert: 'alert',
} as const;

const requestPartsOf = (
  task: PlacedTask,
  viewer: Viewer,
): readonly PartFacts[] => {
  const acts = viewer.actsOn.includes(task.team);
  const assignee = whoCounts(task, viewer);

  return task.requests
    .filter(({ form }) =>
      form === 'alert'
        ? acts
        : assignee === null
          ? viewer.sees.includes(task.team)
          : assignee === viewer.person,
    )
    .map((each) => {
      const open = each.closedAt === null;

      return {
        id: each.id,
        kind: PART_OF[each.form],
        open,
        isWorkedOn: false,
        unread: open && !each.readBy.includes(viewer.person),
        asks: each.asks,
        unreadSince: each.openedAt,
        arrivedAt: each.openedAt,
        interactedAt: each.closedAt ?? each.openedAt,
        resolvedAt: each.closedAt,
        isTheirs: open && acts,
        comesBack: acts && each.isClosedByAPerson,
      };
    });
};

type Allowed = Pick<
  Shown,
  'waiting' | 'told' | 'seen' | 'mayAnswer' | 'mayStop'
>;

// A question asks who has the task, or the whole team while nobody has it, and who it asks by name. Who only wrote in the task is not asked. A
// request asks everybody who sees it and can act on the team.
const waitingFor = (
  item: ShownItem,
  task: PlacedTask,
  viewer: Viewer,
): readonly string[] => {
  const standing = standingOf(task, viewer);
  const isAsked =
    standing === 'assignee' || standing === 'team' || standing === 'asked';
  const questions = isAsked
    ? conversationsIn(task.notes).filter(
        (each) => each.to === null && waitsOnAPerson(each.notes),
      )
    : [];
  const requests = task.requests.filter(
    ({ closedAt }) => closedAt === null && viewer.actsOn.includes(task.team),
  );

  return [
    ...questions.map(({ from }) => `${task.id}:${from}`),
    ...requests.map(({ id }) => id),
  ].filter((id) => item.parts.includes(id));
};

const hasSeenTheAsk = (
  { notes }: Conversation,
  { person }: Viewer,
): boolean => {
  const asked = notes.map(({ kind }) => kind).lastIndexOf('asked');
  const reopenings = notes
    .slice(asked + 1)
    .filter(({ kind }) => kind === 'reopened');

  return (
    itemAt(notes, asked)?.readBy === person ||
    itemAt(reopenings, reopenings.length - 1)?.by.includes(person) === true
  );
};

// Whoever opens or answers a question first is the one of whom it is known, and so is whoever opened its conversation again last.
const hasOpened = (id: string, task: PlacedTask, viewer: Viewer): boolean =>
  task.requests.some(
    (each) => each.id === id && each.readBy.includes(viewer.person),
  ) ||
  conversationsIn(task.notes).some(
    (each) => `${task.id}:${each.from}` === id && hasSeenTheAsk(each, viewer),
  );

// A run always fails in the same way here, so only its first failure since the question, or since somebody opened the conversation again,
// is something new.
const toldAt = (id: string, task: PlacedTask): number => {
  const conversation = conversationsIn(task.notes).find(
    ({ from }) => `${task.id}:${from}` === id,
  );

  if (!conversation) {
    return task.requests.find((each) => each.id === id)?.openedAt ?? 0;
  }

  const askedAt = newestAsk(conversation)?.at ?? 0;
  const turns = [
    askedAt,
    ...conversation.notes.flatMap(({ kind, at }) =>
      kind === 'reopened' && at > askedAt ? at : [],
    ),
  ];
  const news = turns.flatMap(
    (since, place) =>
      task.told.find(
        ({ at, what }) =>
          what === 'failure' &&
          at >= since &&
          at < (itemAt(turns, place + 1) ?? Infinity),
      )?.at ?? [],
  );

  return Math.max(askedAt, ...news);
};

// Who the question waits for may answer it, and who is on the team may stop the run that the item shows. An admin counts as on every team.
const allowedOn = (
  item: ShownItem,
  task: PlacedTask,
  viewer: Viewer,
  showsRun: boolean,
): Allowed => {
  const waiting = [...waitingFor(item, task, viewer)].sort();
  const acts = viewer.actsOn.includes(task.team);
  const isOpen = conversationsIn(task.notes).some(
    ({ from, to }) => `${task.id}:${from}` === item.opensOn && to === null,
  );

  return {
    waiting: waiting.join(),
    told: waiting.map((id) => `${id} ${toldAt(id, task)}`).join(),
    seen: waiting.filter((id) => hasOpened(id, task, viewer)).join(),
    mayAnswer: isOpen && acts && standingOf(task, viewer) !== 'following',
    mayStop: acts && task.run !== null && (isOpen || showsRun),
  };
};

const ofTask = (id: string, item: ShownItem, allowed: Allowed): Shown => ({
  id,
  kind: 'task',
  section: item.section,
  isResolved: item.resolved,
  unreadCount: item.unreadCount,
  latest: item.latest && `${item.latest.count} ${item.latest.kind}`,
  opensOn: item.opensOn,
  firstUnread: item.firstUnread,
  parts: item.parts.join(),
  resolves: [...item.resolves].sort().join(),
  reopens: [...item.reopens].sort().join(),
  ...allowed,
});

const expectedOf = (
  task: PlacedTask,
  viewer: Viewer,
  named: string | null = null,
): readonly Expected[] => {
  if (task.isDeleted || viewer.workspace !== task.workspace) {
    return [];
  }

  const standing = standingOf(task, viewer);
  const conversations = conversationPartsOf(task, viewer, standing).filter(
    (each) => isOnItem(each, task, standing),
  );
  const isAsked = conversations.some(({ open }) => open);
  const showsRun =
    task.run !== null &&
    !isAsked &&
    (standing === 'assignee' || standing === 'following');
  const item = shownOf(
    [...conversations, ...requestPartsOf(task, viewer)],
    {
      follows: standing === 'following' && conversations.length > 0,
      isRunning: showsRun,
    },
    named,
  );
  const newest =
    itemAt(task.notes, task.notes.length - 1)?.at ?? task.createdAt;

  // A run at work has a row of its own while nothing waits on the viewer, beside the resolved item of its task.
  return [
    ...(showsRun && !item?.listedAsOpen
      ? [
          {
            shown: {
              ...plain({
                id: task.id,
                kind: 'run',
                section: standing === 'following' ? 'following' : 'running',
                isResolved: false,
                unreadCount: 0,
              }),
              mayStop: viewer.actsOn.includes(task.team),
            },
            isOpenlyListed: true,
            rankedAt: newest,
            resolvedAt: null,
          },
        ]
      : []),
    ...(item
      ? [
          {
            shown: ofTask(
              task.id,
              item,
              allowedOn(item, task, viewer, showsRun),
            ),
            isOpenlyListed: item.listedAsOpen,
            rankedAt:
              item.section === 'open' ? item.arrivedAt : item.interactedAt,
            resolvedAt: item.resolvedAt,
          },
        ]
      : []),
  ];
};

interface Opened {
  readonly shown: Shown;
  // The places of its notes on the task.
  readonly notes: string;
}

const linksTo = (task: PlacedTask): readonly string[] => [
  task.id,
  ...task.requests.map(({ id }) => id),
  ...conversationsIn(task.notes).map(({ from }) => `${task.id}:${from}`),
  // Nothing was ever asked there.
  `${task.id}:999`,
];

// What somebody finds who follows a link to a task, to a request on it or to a conversation of it.
const openedBy = (
  link: string,
  task: PlacedTask,
  viewer: Viewer,
): Opened | null => {
  if (task.isDeleted || viewer.workspace !== task.workspace) {
    return null;
  }

  if (
    task.requests.some(({ id }) => id === link) &&
    !requestPartsOf(task, viewer).some(({ id }) => id === link)
  ) {
    return null;
  }

  const theirs = standingOf(task, viewer);
  // While whoever has the task cannot act on it, a link still shows them, and those who followed it, what they had. It asks them nothing.
  const had: Standing | null =
    task.assignee === null ||
    whoCounts(task, viewer) !== null ||
    !viewer.sees.includes(task.team)
      ? null
      : task.assignee === viewer.person
        ? 'assignee'
        : task.notes.some(({ by }) => by.includes(viewer.person))
          ? 'following'
          : null;
  const isKept = theirs === null && had !== null;
  const standing = theirs ?? had;
  const conversations = conversationPartsOf(task, viewer, standing).map(
    (each) => (isKept ? { ...each, unread: false } : each),
  );
  const alone = conversations.find(
    (each) => each.id === link && !isOnItem(each, task, standing),
  );
  const item =
    alone &&
    shownOf([alone], { follows: theirs === 'following', isRunning: false });
  const kept = isKept
    ? shownOf(
        [
          ...conversations.filter((each) => isOnItem(each, task, standing)),
          ...requestPartsOf(task, viewer),
        ],
        { follows: false, isRunning: false },
        link,
      )
    : null;
  const shown = item
    ? {
        ...ofTask(link, item, allowedOn(item, task, viewer, false)),
        // Nobody is told of what opens only by its own link.
        seen: '',
      }
    : kept
      ? ofTask(task.id, kept, allowedOn(kept, task, viewer, false))
      : expectedOf(task, viewer, link).find(
          (each) => each.shown.kind === 'task',
        )?.shown;

  if (!shown) {
    return null;
  }

  const conversation = conversationsIn(task.notes).find(
    ({ from }) => `${task.id}:${from}` === shown.opensOn,
  );

  return {
    shown,
    notes: (conversation?.notes ?? [])
      .map((_note, index) => (conversation?.from ?? 0) + index)
      .join(),
  };
};

const bool = [false, true] as const;

const CHATS = [PEOPLE.leon.value, PEOPLE.ola.value].flatMap((starter) =>
  [TEAM, OTHER_TEAM].flatMap((team) =>
    [WORKSPACE, 'ws_2'].flatMap((workspace) =>
      bool.flatMap((runs) =>
        bool.flatMap((waits) =>
          bool.flatMap((isResolved) =>
            (['nothing new', 'news read', 'news unread'] as const).map(
              (news) => ({
                starter,
                team,
                workspace,
                runs,
                waits,
                isResolved,
                news,
              }),
            ),
          ),
        ),
      ),
    ),
  ),
);

const NOTICES = [TEAM, OTHER_TEAM, null].flatMap((team) =>
  (team === null
    ? [null]
    : [null, PEOPLE.leon.value, PEOPLE.maya.value, 'user_ada']
  ).flatMap((addressee) =>
    [WORKSPACE, 'ws_2'].flatMap((workspace) =>
      bool.map((isResolved) => ({ team, addressee, workspace, isResolved })),
    ),
  ),
);

// Chats and notices lie between the tasks, some of them at one instant.
const chatAt = (index: number): number => START + index * 7 * MINUTE;
const noticeAt = (index: number): number => START + index * 14 * MINUTE;

const expectedChats = (viewer: Viewer): readonly Expected[] =>
  CHATS.flatMap((each, index) => {
    if (
      each.starter !== viewer.person ||
      each.workspace !== viewer.workspace ||
      !viewer.sees.includes(each.team)
    ) {
      return [];
    }

    const works = each.runs || each.waits;
    const isResolved = each.isResolved && !works;
    const unread = each.news === 'news unread';
    const at = chatAt(index);

    return [
      {
        shown: plain({
          id: `chat_${index}`,
          kind: 'chat',
          section: unread
            ? 'open'
            : isResolved
              ? 'resolved'
              : works
                ? 'running'
                : 'open',
          isResolved,
          unreadCount: unread ? 1 : 0,
        }),
        isOpenlyListed: !isResolved,
        rankedAt: unread || !works ? at : at + 2 * MINUTE,
        resolvedAt: isResolved ? at + 4 * MINUTE : null,
      },
    ];
  });

const expectedNotices = (viewer: Viewer): readonly Expected[] =>
  NOTICES.flatMap((each, index) => {
    const reaches =
      each.team === null
        ? viewer.isAdmin
        : viewer.sees.includes(each.team) &&
          (each.addressee === null || each.addressee === viewer.person);

    const acts =
      each.team === null ? viewer.isAdmin : viewer.actsOn.includes(each.team);

    return reaches && each.workspace === viewer.workspace
      ? [
          {
            shown: {
              ...plain({
                id: `notice_${index}`,
                kind: 'notice',
                section: each.isResolved ? 'resolved' : 'open',
                isResolved: each.isResolved,
                unreadCount: each.isResolved ? 0 : 1,
              }),
              resolves: acts && !each.isResolved ? `notice_${index}` : '',
              reopens: acts && each.isResolved ? `notice_${index}` : '',
            },
            isOpenlyListed: !each.isResolved,
            rankedAt: noticeAt(index),
            resolvedAt: each.isResolved ? noticeAt(index) + MINUTE : null,
          },
        ]
      : [];
  });

interface History {
  readonly steps: readonly InboxStep[];
  readonly facts: PlacedTask;
  readonly task: Task;
  readonly requests: readonly InboxRequest[];
}

const OURS: Place = { workspace: WORKSPACE, team: TEAM };

// Every sequence of up to three steps that can come to a task, and of four where a question or a failure comes first. The short ones come to a task of another
// team and to one of another workspace too.
const HISTORIES: readonly History[] = [
  ...[
    ...inboxHistories(3),
    ...inboxHistories(4, 'the run asks').filter(({ length }) => length === 4),
    ...inboxHistories(4, 'the run fails').filter(({ length }) => length === 4),
  ].map((steps) => ({ steps, place: OURS })),
  ...[
    { workspace: WORKSPACE, team: OTHER_TEAM },
    { workspace: 'ws_2', team: TEAM },
  ].flatMap((place) => inboxHistories(2).map((steps) => ({ steps, place }))),
].map(({ steps, place }, index) => {
  const at = START + index * 20 * SECOND;
  const state = inboxStateAfter(`task_${index}`, steps, at);

  if (!state) {
    throw new Error(`${steps.join(', ')} cannot come twice`);
  }

  return {
    steps,
    facts: { ...factsOf(state), ...place, told: toldBy(steps, at) },
    task: state.task,
    requests: state.requests,
  };
});

const STEPS_OF = new Map(
  HISTORIES.map(({ facts, steps }) => [facts.id, steps.join(', ')]),
);

const expectedFor = (viewer: Viewer): readonly Expected[] => [
  ...HISTORIES.flatMap(({ facts }) => expectedOf(facts, viewer)),
  ...expectedChats(viewer),
  ...expectedNotices(viewer),
];

const LANES = 8;

const storeStations = async (db: TestDatabase['db']): Promise<void> => {
  await db.insert(schema.workStation).values(
    LINE.stations.map((each) => ({
      stationId: each.id.value,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE.id.value,
      lineKey: 'delivery',
      lineName: 'Delivery',
      key: each.key.value,
      name: each.name.value,
      kind: each.kind,
      color: '#7a7a7a',
      position: each.position,
    })),
  );
};

const storeChats = async (db: TestDatabase['db']): Promise<void> => {
  await db.insert(schema.chat).values(
    CHATS.map((each, index) => ({
      id: `chat_${index}`,
      workspaceId: each.workspace,
      teamId: each.team,
      startedById: each.starter,
      title: `Chat ${index}`,
      harness: 'dev',
      currentRunId: each.runs ? `run_of_chat_${index}` : null,
      readAt:
        each.news === 'news read' ? new Date(chatAt(index) + 3 * MINUTE) : null,
      resolvedAt: each.isResolved ? new Date(chatAt(index) + 4 * MINUTE) : null,
      createdAt: new Date(chatAt(index)),
    })),
  );
  await db.insert(schema.chatMessage).values(
    CHATS.flatMap((each, index) => {
      const at = (minutes: number) =>
        new Date(chatAt(index) + minutes * MINUTE);

      return [
        {
          chatId: `chat_${index}`,
          position: 0,
          kind: 'message' as const,
          body: 'Why do retries fail?',
          at: at(0),
          authorId: each.starter,
          acknowledgedAt: each.waits ? null : at(1),
        },
        {
          chatId: `chat_${index}`,
          position: 1,
          kind:
            each.news === 'nothing new'
              ? ('message' as const)
              : ('failed' as const),
          body: 'The queue is full.',
          at: at(2),
          acknowledgedAt: at(2),
        },
      ];
    }),
  );
};

const storeNotices = async (db: TestDatabase['db']): Promise<void> => {
  await db.insert(schema.notice).values(
    NOTICES.map((each, index) => ({
      id: `notice_${index}`,
      workspaceId: each.workspace,
      teamId: each.team,
      addresseeId: each.addressee,
      form: 'advice' as const,
      subject: `subject_${index}`,
      link: '/lines',
      linkLabel: 'Open',
      headline: `Notice ${index}`,
      points: [],
      createdAt: new Date(noticeAt(index)),
      resolvedAt: each.isResolved ? new Date(noticeAt(index) + MINUTE) : null,
    })),
  );
};

let database: TestDatabase;
let reader: DrizzleInboxReader;

beforeAll(async () => {
  database = await openDatabase('inbox_readings');
  const context = new DrizzleContext(database.db);
  const quiet = { dispatch: async () => {} };
  const tasks = new DrizzleTaskRepository(context, quiet);
  const requests = new DrizzleInboxRequestRepository(
    context,
    quiet,
    partial({}),
  );

  await storeStations(database.db);
  await storeChats(database.db);
  await storeNotices(database.db);
  await Promise.all(
    Array.from({ length: LANES }, (_none, lane) =>
      context.inTransaction(async () => {
        for (const [index, each] of HISTORIES.entries()) {
          if (index % LANES === lane) {
            await tasks.add(each.task);
            for (const request of each.requests) {
              await requests.add(request);
            }
            if (each.facts.isDeleted) {
              await tasks.remove(each.task);
            }
          }
        }
      }),
    ),
  );
  await storePlaces(
    database.db,
    HISTORIES.map(({ facts }) => facts).filter(
      ({ workspace, team }) => workspace !== WORKSPACE || team !== TEAM,
    ),
  );
  // The database plans by what it counted, and it has not counted the new rows yet.
  await database.db.execute('analyze');
  reader = new DrizzleInboxReader(
    database.db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    runReadModelIn(context),
  );
}, 300_000);

afterAll(async () => {
  await database.close();
});

const byId = (one: { id: string }, other: { id: string }): number =>
  one.id < other.id ? -1 : 1;

const inWords = (each: Shown): string =>
  [
    `${each.kind} under ${each.section}`,
    each.isResolved ? 'resolved' : 'not resolved',
    `${each.unreadCount} unread`,
    `says ${each.latest ?? 'nothing'}`,
    `opens on ${each.opensOn ?? 'no conversation'}`,
    `first unread ${each.firstUnread ?? 'none'}`,
    `parts ${each.parts}`,
    `waiting ${each.waiting}`,
    `told ${each.told}`,
    `seen ${each.seen}`,
    `resolves ${each.resolves}`,
    `reopens ${each.reopens}`,
    each.mayAnswer ? 'may answer' : 'may not answer',
    each.mayStop ? 'may stop the run' : 'may not stop a run',
  ].join('; ');

// The first few that differ, each with the steps that led there.
const differencesIn = (
  found: readonly Shown[],
  expected: readonly Shown[],
): readonly unknown[] => {
  const shown = new Map<string, Shown[]>();

  for (const each of found) {
    shown.set(each.id, [...(shown.get(each.id) ?? []), each]);
  }

  const wanted = new Map(expected.map((each) => [each.id, each]));

  return [...new Set([...shown.keys(), ...wanted.keys()])]
    .map((id) => ({
      id,
      steps: STEPS_OF.get(id) ?? id,
      found: (shown.get(id) ?? []).map(inWords).join(' and '),
      expected: [wanted.get(id) ?? []].flat().map(inWords).join(),
    }))
    .filter((each) => each.found !== each.expected)
    .sort(byId)
    .slice(0, 5);
};

const unsortedIn = (times: readonly number[]): readonly number[] =>
  times.filter((at, index) => at > (itemAt(times, index - 1) ?? Infinity));

const MOST_PAGES = 2_000;
const SLOW_MS = 240_000;

const resolvedPagesFor = async (
  viewer: Viewer,
  limit: number,
  between: () => Promise<void> = async () => {},
): Promise<readonly InboxEntrySummary[]> => {
  const entries: InboxEntrySummary[] = [];
  let before: string | null = null;

  for (let page = 0; page < MOST_PAGES; page += 1) {
    const { items, next } = await reader.resolved(scopeOf(viewer), {
      before,
      limit,
    });

    entries.push(...items);

    if (next === null) {
      return entries;
    }

    before = next;
    await between();
  }

  throw new Error(`more than ${MOST_PAGES} pages of ${limit}`);
};

// Several at a time, as most of it is waiting for the database.
const inLanes = async <T,>(
  all: readonly T[],
  work: (each: T) => Promise<void>,
): Promise<void> => {
  const left = [...all];

  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let each = left.pop(); each !== undefined; each = left.pop()) {
        await work(each);
      }
    }),
  );
};

// Two of each sort of task that a link can meet, and some of all.
const SAMPLED = ((): readonly History[] => {
  const met = new Map<string, number>();

  return HISTORIES.filter(({ facts }, index) => {
    const conversations = conversationsIn(facts.notes);
    const sort = [
      facts.workspace,
      facts.team,
      facts.assignee,
      facts.isFinished,
      facts.run !== null,
      Math.min(conversations.length, 2),
      conversations.some(({ to }) => to === null),
      ...facts.requests.map(({ form }) => form).sort(),
    ].join();
    const before = met.get(sort) ?? 0;

    met.set(sort, before + 1);

    return before < 2 || index % 47 === 0;
  });
})();

it('reads as many tasks, chats and notices as it says', () => {
  // A new refusal of the domain would leave tasks out in silence.
  const ours = HISTORIES.filter(
    ({ facts }) => facts.workspace === WORKSPACE && facts.team === TEAM,
  );

  expect({
    ours: ours.length,
    elsewhere: HISTORIES.length - ours.length,
    chats: CHATS.length,
    notices: NOTICES.length,
  }).toEqual({ ours: 4107, elsewhere: 282, chats: 192, notices: 36 });
});

describe.each(Object.entries(VIEWERS))(
  'the inbox of %s, read from the database (e2e)',
  { timeout: SLOW_MS },
  (_name, viewer) => {
    it('lists what is open once each, as the facts say', async () => {
      const listed = await reader.openAbout(scopeOf(viewer), null);
      const expected = expectedFor(viewer).filter(
        (each) => each.isOpenlyListed,
      );

      expect(
        differencesIn(
          listed.map(({ entry }) => shownBy(entry)),
          expected.map(({ shown }) => shown),
        ),
      ).toEqual([]);
      expect(unsortedIn(listed.map(({ at }) => at.getTime()))).toEqual([]);

      const rankedAt = new Map(
        expected.map((each) => [each.shown.id, each.rankedAt]),
      );

      expect(
        listed
          .filter(
            ({ entry, at }) => rankedAt.get(shownBy(entry).id) !== at.getTime(),
          )
          .map(({ entry }) => STEPS_OF.get(shownBy(entry).id) ?? entry.id)
          .slice(0, 5),
      ).toEqual([]);
    });

    it.each([50, 200])(
      'lists what is resolved once each, newest first, in pages of %i',
      async (limit) => {
        const listed = await resolvedPagesFor(viewer, limit);
        const expected = expectedFor(viewer).filter(
          (each) => each.shown.isResolved,
        );
        const resolvedAt = new Map(
          expected.map((each) => [each.shown.id, each.resolvedAt ?? 0]),
        );

        expect(
          differencesIn(
            listed.map(shownBy),
            expected.map(({ shown }) => shown),
          ),
        ).toEqual([]);
        expect(
          unsortedIn(listed.map(({ id }) => resolvedAt.get(id) ?? 0)),
        ).toEqual([]);
      },
    );

    it('opens by each link what it names, with the notes of that conversation alone, and nothing that is not theirs', async () => {
      const wrong: unknown[] = [];

      await inLanes(
        SAMPLED.flatMap(({ facts, steps }) =>
          linksTo(facts).map((link) => ({ link, facts, steps })),
        ),
        async ({ link, facts, steps }) => {
          const found = await reader.item(scopeOf(viewer), link);
          const expected = openedBy(link, facts, viewer);
          const opened =
            found &&
            `${inWords(shownBy(found))}; notes ${found.notes.map(({ position }) => position).join()}`;

          if (
            found?.id !== expected?.shown.id ||
            opened !==
              (expected &&
                `${inWords(expected.shown)}; notes ${expected.notes}`)
          ) {
            wrong.push({ link, steps: steps.join(', '), opened, expected });
          }
        },
      );

      expect(wrong.slice(0, 5)).toEqual([]);
    });

    it('opens a notice that is theirs, and no other', async () => {
      const found = await Promise.all(
        NOTICES.map((_notice, index) =>
          reader.notice(scopeOf(viewer), `notice_${index}`),
        ),
      );

      expect(
        differencesIn(
          found.flatMap((each) => (each ? [shownBy(each)] : [])),
          expectedNotices(viewer).map(({ shown }) => shown),
        ),
      ).toEqual([]);
    });

    it('opens no task by the id of a chat or a notice', async () => {
      const found = await Promise.all(
        [
          ...CHATS.map((_chat, index) => `chat_${index}`),
          ...NOTICES.map((_notice, index) => `notice_${index}`),
        ].map((id) => reader.item(scopeOf(viewer), id)),
      );

      expect(found.filter((each) => each !== null)).toEqual([]);
    });

    it('finds, asked for every task, chat and notice there is, only what is open and theirs', async () => {
      const found = await reader.openAbout(scopeOf(viewer), {
        taskIds: HISTORIES.map(({ facts }) => facts.id),
        chatIds: CHATS.map((_chat, index) => `chat_${index}`),
        noticeIds: NOTICES.map((_notice, index) => `notice_${index}`),
      });

      expect(
        differencesIn(
          found.map(({ entry }) => shownBy(entry)),
          expectedFor(viewer)
            .filter((each) => each.isOpenlyListed)
            .map(({ shown }) => shown),
        ),
      ).toEqual([]);
    });

    it('finds the open item that an arrival is about, and none that is not theirs', async () => {
      const wrong: unknown[] = [];
      const open = new Map(
        expectedFor(viewer)
          .filter(
            ({ shown, isOpenlyListed }) =>
              isOpenlyListed && ['task', 'notice'].includes(shown.kind),
          )
          .map(({ shown }) => [shown.id, shown]),
      );

      await inLanes(
        [
          ...SAMPLED.flatMap(({ facts }) =>
            [
              ...facts.requests.map(({ id }) => id),
              ...conversationsIn(facts.notes).map(
                ({ from }) => `${facts.id}:${from}`,
              ),
            ].map((id) => ({ kind: 'task' as const, id, on: facts.id })),
          ),
          ...NOTICES.map((_notice, index) => ({
            kind: 'notice' as const,
            id: `notice_${index}`,
            on: `notice_${index}`,
          })),
        ],
        async ({ kind, id, on }) => {
          const found = await reader.openWith(scopeOf(viewer), { kind, id });
          const item = open.get(on);
          const expected =
            item && (kind === 'notice' || item.parts.split(',').includes(id))
              ? item
              : null;
          const holds =
            found &&
            (found.kind !== 'task' ||
              found.parts.some((each) => each.id === id))
              ? shownBy(found)
              : null;

          if (
            (holds && inWords(holds)) !== (expected && inWords(expected)) ||
            holds?.id !== expected?.id ||
            (found !== null && item === undefined)
          ) {
            wrong.push({ id, steps: STEPS_OF.get(on), found, expected });
          }
        },
      );

      expect(wrong.slice(0, 5)).toEqual([]);
    });
  },
);

describe(
  'the resolved inbox read page by page while it changes (e2e)',
  { timeout: SLOW_MS },
  () => {
    it('neither loses nor repeats an item that nobody touches', async () => {
      const viewer = member(PEOPLE.leon.value);
      const scope = scopeOf(viewer);
      const isAloneIn = new Map(
        HISTORIES.filter(
          ({ facts }) =>
            facts.requests.length === 1 &&
            conversationsIn(facts.notes).length === 0,
        ).map(({ facts }) => [facts.id, itemAt(facts.requests, 0)?.id ?? '']),
      );
      const before = await resolvedPagesFor(viewer, 200);
      const open = (await reader.open(scope)).filter(
        ({ kind, id }) => kind === 'task' && isAloneIn.has(id),
      );
      const alone = before.filter(({ id }) => isAloneIn.has(id));
      const touched = new Set<string>();
      let turn = 0;

      const changes = async (
        entry: InboxEntrySummary | undefined,
        resolvedAt: Date | null,
      ): Promise<void> => {
        const request = entry && isAloneIn.get(entry.id);

        if (entry && request !== undefined) {
          touched.add(entry.id);
          await storeResolvedAt(database.db, request, resolvedAt);
        }
      };

      const seen = await resolvedPagesFor(viewer, 20, async () => {
        const now = new Date(START + 1000 * 60 * MINUTE + turn * SECOND);

        // One is closed now, the newest of the list is opened again, and so is the oldest.
        await changes(itemAt(open, turn), now);
        await changes(itemAt(alone, turn), null);
        await changes(itemAt(alone, alone.length - 1 - turn), null);
        turn += 1;
      });
      const ids = seen.map(({ kind, id }) => `${kind} ${id}`);

      expect(turn).toBeGreaterThan(10);
      expect(new Set(ids).size).toBe(ids.length);
      expect(seen.map(({ id }) => id).filter((id) => !touched.has(id))).toEqual(
        before.map(({ id }) => id).filter((id) => !touched.has(id)),
      );
    });
  },
);
