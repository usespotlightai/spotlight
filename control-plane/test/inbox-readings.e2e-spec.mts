// What each person finds in their inbox, read from the database, for every way that a task can come to stand.
//
//   a run asks, maya gets it, ola writes in      // → maya has it, unread; ola follows it; leon has nothing
//   a run asks, leon resolves it, memories come  // → leon has one item with both, unread for the memories
//   the task is deleted                          // → nobody has it
//
// Not here: a task on hold, a move that waits, a run that was stopped or suspended, a message with several authors, a question about a task
// that was completed and opened again, texts and stations, and more things closed at one instant than a page reads, where the pages stop.
//
// As it is today, which nothing else says: a question that was answered before anybody opened it stays unread, and a conversation in which a run
// failed is shown as a failure, also once a later run asks a question in it.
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
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleInboxRequestRepository } from '@work/infrastructure/persistence/drizzle/repositories/inbox-request.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type PartFacts, shownOf } from './seams/inbox-items';
import { openDatabase, type TestDatabase } from './support/database';
import {
  factsOf,
  inboxHistories,
  inboxStateAfter,
  type InboxStep,
  type NoteFacts,
  storeResolvedAt,
  type TaskFacts,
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
}

const member = (person: string): Viewer => ({
  person,
  workspace: WORKSPACE,
  sees: [TEAM, OTHER_TEAM],
  actsOn: [TEAM],
  joined: [TEAM],
  isAdmin: false,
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
  'ola, once no admin any more': {
    ...member(PEOPLE.ola.value),
    actsOn: [],
    joined: [],
  },
  'maya, on another team now': {
    ...member(PEOPLE.maya.value),
    actsOn: [OTHER_TEAM],
    joined: [OTHER_TEAM],
  },
  'leon, once the team is gone': {
    ...member(PEOPLE.leon.value),
    sees: [OTHER_TEAM],
    actsOn: [],
    joined: [],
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
  teamsJoined: new Set(viewer.joined),
  isAdmin: viewer.isAdmin,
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
  ...(entry.kind === 'task'
    ? {
        latest: entry.latest && `${entry.latest.count} ${entry.latest.kind}`,
        opensOn: entry.conversationId,
        firstUnread: entry.firstUnread?.partId ?? null,
        parts: entry.parts.map(({ id }) => id).join(),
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

const waitsOnAPerson = ({ notes }: Conversation): boolean => {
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

type Standing = 'assignee' | 'team' | 'asked' | 'following';

const standingOf = (task: TaskFacts, viewer: Viewer): Standing | null => {
  if (!viewer.sees.includes(TEAM)) {
    return null;
  }

  if (task.assignee === viewer.person) {
    return 'assignee';
  }

  if (task.assignee === null && viewer.joined.includes(TEAM)) {
    return 'team';
  }

  const open = conversationsIn(task.notes).find(({ to }) => to === null);

  if (open && newestAsk(open)?.asksOf === viewer.person) {
    return 'asked';
  }

  return task.assignee !== null &&
    task.notes.some(({ by }) => by.includes(viewer.person))
    ? 'following'
    : null;
};

const conversationPartsOf = (
  task: TaskFacts,
  viewer: Viewer,
  standing: Standing | null,
): readonly PartFacts[] => {
  if (standing === null) {
    return [];
  }

  const all = conversationsIn(task.notes);
  const acts = viewer.actsOn.includes(TEAM);

  return all
    .filter(({ to }) =>
      to === null ? !task.isFinished : standing === 'assignee',
    )
    .map((each) => {
      const open = each.to === null;
      const closing = itemAt(each.notes, each.notes.length - 1);
      const unread = each.notes.filter(
        ({ kind, isRead }) => kind === 'asked' && !isRead,
      );
      const last = open ? itemAt(task.notes, task.notes.length - 1) : closing;

      return {
        id: `${task.id}:${each.from}`,
        kind: each.notes.some(({ isFailure }) => isFailure)
          ? 'failure'
          : 'question',
        open,
        isWorkedOn: open && task.run !== null && !waitsOnAPerson(each),
        unread:
          unread.length > 0 && !task.isFinished && standing !== 'following',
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

const PART_OF = {
  memories: 'memories',
  'task-proposals': 'proposals',
  alert: 'alert',
} as const;

const requestPartsOf = (
  task: TaskFacts,
  viewer: Viewer,
): readonly PartFacts[] => {
  const acts = viewer.actsOn.includes(TEAM);

  return task.requests
    .filter(({ form }) =>
      form === 'alert'
        ? acts
        : task.assignee === null
          ? viewer.sees.includes(TEAM)
          : task.assignee === viewer.person,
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

const expectedOf = (task: TaskFacts, viewer: Viewer): readonly Expected[] => {
  if (task.isDeleted || viewer.workspace !== WORKSPACE) {
    return [];
  }

  const standing = standingOf(task, viewer);
  const conversations = conversationPartsOf(task, viewer, standing);
  const isAsked = conversations.some(({ open }) => open);
  const showsRun =
    task.run !== null &&
    !isAsked &&
    (standing === 'assignee' || standing === 'following');
  const item = shownOf([...conversations, ...requestPartsOf(task, viewer)], {
    follows: standing === 'following' && conversations.length > 0,
    isRunning: showsRun,
  });
  const newest =
    itemAt(task.notes, task.notes.length - 1)?.at ?? task.createdAt;

  // A run at work has a row of its own while nothing waits on the viewer, beside the resolved item of its task.
  return [
    ...(showsRun && !item?.listedAsOpen
      ? [
          {
            shown: plain({
              id: task.id,
              kind: 'run',
              section: standing === 'following' ? 'following' : 'running',
              isResolved: false,
              unreadCount: 0,
            }),
            isOpenlyListed: true,
            rankedAt: newest,
            resolvedAt: null,
          },
        ]
      : []),
    ...(item
      ? [
          {
            shown: {
              id: task.id,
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
            },
            isOpenlyListed: item.listedAsOpen,
            rankedAt:
              item.section === 'open' ? item.arrivedAt : item.interactedAt,
            resolvedAt: item.resolvedAt,
          },
        ]
      : []),
  ];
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

    return reaches && each.workspace === viewer.workspace
      ? [
          {
            shown: plain({
              id: `notice_${index}`,
              kind: 'notice',
              section: each.isResolved ? 'resolved' : 'open',
              isResolved: each.isResolved,
              unreadCount: each.isResolved ? 0 : 1,
            }),
            isOpenlyListed: !each.isResolved,
            rankedAt: noticeAt(index),
            resolvedAt: each.isResolved ? noticeAt(index) + MINUTE : null,
          },
        ]
      : [];
  });

interface History {
  readonly steps: readonly InboxStep[];
  readonly facts: TaskFacts;
  readonly task: Task;
  readonly requests: readonly InboxRequest[];
}

// Every sequence of up to three steps that can come to a task, and of four where a question comes first.
const HISTORIES: readonly History[] = [
  ...inboxHistories(3),
  ...inboxHistories(4, 'the run asks').filter(({ length }) => length === 4),
].map((steps, index) => {
  const state = inboxStateAfter(
    `task_${index}`,
    steps,
    START + index * 20 * SECOND,
  );

  if (!state) {
    throw new Error(`${steps.join(', ')} cannot come twice`);
  }

  return {
    steps,
    facts: factsOf(state),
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
    `resolves ${each.resolves}`,
    `reopens ${each.reopens}`,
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
const SLOW_MS = 120_000;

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

    it('opens the item of a task as it is listed, and nothing that is not theirs', async () => {
      const sampled = HISTORIES.filter((_each, index) => index % 47 === 0);
      const wrong: unknown[] = [];

      for (const { facts, steps } of sampled) {
        const expected = expectedOf(facts, viewer).find(
          ({ shown }) => shown.kind === 'task',
        );
        const links = [
          facts.id,
          ...facts.requests.map(({ id }) => id),
          ...conversationsIn(facts.notes).map(
            ({ from }) => `${facts.id}:${from}`,
          ),
        ];
        const mayOpen =
          expected !== undefined ||
          (!facts.isDeleted &&
            viewer.workspace === WORKSPACE &&
            standingOf(facts, viewer) !== null);

        for (const link of mayOpen ? [facts.id] : links) {
          const found = await reader.item(scopeOf(viewer), link);
          const shown = found && inWords(shownBy(found));

          if (shown !== (expected ? inWords(expected.shown) : null)) {
            wrong.push({ link, steps: steps.join(', '), shown });
          }
        }
      }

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
