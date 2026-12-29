import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import {
  encodeCursor,
  sortableTimeOf,
} from '@platform/persistence/drizzle/keyset';
import { InvalidPageCursorError } from '@shared-kernel/application/errors/invalid-page-cursor.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { PageRequest } from '@work/application/dto/page.dto';
import type {
  InboxEntrySummary,
  InboxItemSummary,
} from '@work/application/ports/inbox-reader.port';
import { conversationsOf } from '@work/domain/services/conversations';
import { anyUnread } from '@work/domain/services/unread';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleRunReader } from '@work/infrastructure/persistence/drizzle/readers/run.reader';
import { DrizzleTaskReader } from '@work/infrastructure/persistence/drizzle/readers/task.reader';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { runFactsOver } from './support/run-facts';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

const taskOf = (
  entry: InboxEntrySummary | undefined,
): InboxItemSummary | undefined => (entry?.kind === 'task' ? entry : undefined);

let database: TestDatabase;
let db: DrizzleDatabase;

beforeAll(async () => {
  database = await openDatabase('list_paging');
  db = database.db;
}, 60_000);

afterAll(async () => {
  await database.close();
});

const at = (minute: number) => new Date(Date.UTC(2026, 9, 20, 9, minute, 0, 0));

const pageAfter = (next: string | null, limit: number): PageRequest => ({
  before: next,
  limit,
});

const aLine = async () => {
  const workspaceId = randomUUID();
  const teamId = `team_${randomUUID()}`;
  const lineId = randomUUID();
  const work = randomUUID();
  const completed = randomUUID();
  const viewer = `user_${randomUUID()}`;

  await db.insert(schema.line).values({
    id: lineId,
    key: `delivery-${lineId}`,
    workspaceId,
    teamId,
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: work,
      key: 'implementation',
      workspaceId,
      lineId,
      name: 'Implementation',
      position: 0,
    },
    {
      id: completed,
      key: 'completed',
      workspaceId,
      lineId,
      name: 'Completed',
      position: 1,
      kind: 'completed',
    },
  ]);

  const addTask = async (input: {
    stationId: string;
    title?: string;
    description?: string;
    rank?: string;
    finishedAt?: Date | null;
    running?: boolean;
  }) => {
    const taskId = randomUUID();

    await db.insert(schema.task).values({
      id: taskId,
      branch: `feat/test-${taskId}`,
      openedFrom: 'person',
      workspaceId,
      stationId: input.stationId,
      title: input.title ?? `Task ${taskId}`,
      description: input.description ?? null,
      rank: input.rank ?? 'i',
      assigneeId: viewer,
      finishedAt: input.finishedAt ?? null,
      currentRunId: input.running ? randomUUID() : null,
    });

    return taskId;
  };

  const addNotes = async (
    taskId: string,
    kinds: readonly {
      kind: 'asked' | 'answered' | 'passed' | 'reopened' | 'message';
      at: Date;
      voice?: 'station' | 'person' | 'world';
      unseen?: boolean;
      form?: 'words' | 'resolved';
    }[],
  ) => {
    const closing = new Set(
      conversationsOf(kinds.map((each) => each.kind)).flatMap((each) =>
        each.to === null ? [] : [each.to.value],
      ),
    );

    await db
      .update(schema.task)
      .set({
        unreadAsk: anyUnread(
          kinds.map((each) => ({
            kind: each.kind,
            readAt: each.unseen ? null : each.at,
          })),
        ),
      })
      .where(eq(schema.task.id, taskId));
    await db.insert(schema.taskNote).values(
      kinds.map((each, position) => ({
        taskId,
        position,
        station: 'Implementation',
        stationId: work,
        body: `${each.kind} ${position}`,
        at: each.at,
        voice:
          each.voice ??
          (each.kind === 'asked' ? ('station' as const) : ('person' as const)),
        kind: each.kind,
        form: each.form ?? ('words' as const),
        readAt: each.unseen ? null : each.at,
        closesConversation: closing.has(position),
      })),
    );
  };

  const addRequest = async (input: {
    taskId: string;
    openedAt: Date;
    resolvedAt?: Date | null;
  }) => {
    const id = randomUUID();

    await db.insert(schema.inboxRequest).values({
      id,
      workspaceId,
      taskId: input.taskId,
      form: 'memories',
      about: id,
      createdAt: input.openedAt,
      openedAt: input.openedAt,
      resolvedAt: input.resolvedAt ?? null,
    });

    return id;
  };

  return {
    workspaceId,
    teamId,
    work,
    completed,
    viewer,
    addTask,
    addNotes,
    addRequest,
  };
};

const inboxOf = (workspaceId: string, teamId: string) => {
  const reader = new DrizzleInboxReader(
    db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    runFactsOver(db),
  );
  const scope = (viewer: UserId) => ({
    workspaceId,
    viewer,
    teamsSeen: new Set([teamId]),
    teamsActedOn: new Set([teamId]),
    teamsJoined: new Set<string>(),
    isAdmin: false,
    teamActors: new Map([[teamId, TeamActors.of([viewer])]]),
  });

  return {
    openForWorkspaceMember: (_slug: string, viewer: UserId) =>
      reader.open(scope(viewer)),
    resolvedForWorkspaceMember: (
      _slug: string,
      viewer: UserId,
      page: PageRequest,
    ) => reader.resolved(scope(viewer), page),
    itemForWorkspaceMember: (_slug: string, viewer: UserId, itemId: string) =>
      reader.item(scope(viewer), itemId),
  };
};

const boardOf = (_workspaceId: string) => {
  const reader = new DrizzleTaskReader(
    db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    runFactsOver(db),
  );

  return {
    listForTeamMember: (
      team: TeamId,
      _viewer: UserId,
      listing: Parameters<DrizzleTaskReader['listForTeam']>[1],
    ) => reader.listForTeam(team, listing),
  };
};

describe('the inbox, open and resolved', () => {
  it('lists a task with an open conversation in Open with its newest note, and only tasks with nothing open in Resolved', async () => {
    const line = await aLine();
    const first = await line.addTask({ stationId: line.work });
    const second = await line.addTask({ stationId: line.work });

    await line.addNotes(first, [
      { kind: 'asked', at: at(0) },
      { kind: 'passed', at: at(1) },
      { kind: 'asked', at: at(5) },
      { kind: 'answered', at: at(6) },
    ]);
    await line.addNotes(second, [
      { kind: 'asked', at: at(2) },
      { kind: 'passed', at: at(3) },
    ]);

    const inbox = inboxOf(line.workspaceId, line.teamId);
    const viewer = UserId.of(line.viewer);

    const open = await inbox.openForWorkspaceMember('acme', viewer);

    expect(open.map((each) => each.id)).toEqual([first]);
    expect(taskOf(firstOf(open))).toMatchObject({
      conversationId: `${first}:2`,
      lastNote: { body: 'answered 3' },
    });

    const one = await inbox.resolvedForWorkspaceMember(
      'acme',
      viewer,
      pageAfter(null, 1),
    );
    const two = await inbox.resolvedForWorkspaceMember(
      'acme',
      viewer,
      pageAfter(one.next ?? null, 1),
    );

    expect(one.items.map((each) => each.id)).toEqual([second]);
    expect(taskOf(firstOf(one.items))?.lastNote?.body).toBe('passed 1');
    expect(two).toEqual({ items: [], next: null });
  });

  it('lists open conversations by arrival, not by their newest note', async () => {
    const line = await aLine();
    const arrivedFirst = await line.addTask({ stationId: line.work });
    const arrivedLast = await line.addTask({ stationId: line.work });

    await line.addNotes(arrivedFirst, [
      { kind: 'asked', at: at(0) },
      { kind: 'answered', at: at(20) },
    ]);
    await line.addNotes(arrivedLast, [{ kind: 'asked', at: at(10) }]);

    const open = await inboxOf(
      line.workspaceId,
      line.teamId,
    ).openForWorkspaceMember('acme', UserId.of(line.viewer));

    expect(open.map((each) => each.id)).toEqual([arrivedLast, arrivedFirst]);
  });

  const runningTask = async (
    line: Awaited<ReturnType<typeof aLine>>,
    askedAt: number,
    messageAt?: { minute: number; voice: 'station' | 'world' },
  ) => {
    const taskId = await line.addTask({ stationId: line.work, running: true });

    await line.addNotes(taskId, [
      { kind: 'asked', at: at(askedAt) },
      { kind: 'answered', at: at(askedAt + 1) },
      ...(messageAt
        ? [
            {
              kind: 'message' as const,
              at: at(messageAt.minute),
              voice: messageAt.voice,
            },
          ]
        : []),
    ]);

    return taskId;
  };

  const openIds = async (line: Awaited<ReturnType<typeof aLine>>) =>
    (
      await inboxOf(line.workspaceId, line.teamId).openForWorkspaceMember(
        'acme',
        UserId.of(line.viewer),
      )
    ).map((each) => each.id);

  it('lists running tasks by their newest note, so an agent note or a world message moves one to the top', async () => {
    const line = await aLine();
    const plain = await runningTask(line, 10);
    const agentNoted = await runningTask(line, 0, {
      minute: 20,
      voice: 'station',
    });
    const worldNoted = await runningTask(line, 2, {
      minute: 30,
      voice: 'world',
    });

    expect(await openIds(line)).toEqual([worldNoted, agentNoted, plain]);
  });

  it('keeps an open task in place when an agent note arrives', async () => {
    const line = await aLine();
    const noted = await line.addTask({ stationId: line.work });
    const later = await line.addTask({ stationId: line.work });

    await line.addNotes(noted, [
      { kind: 'asked', at: at(0) },
      { kind: 'message', at: at(20), voice: 'station' },
    ]);
    await line.addNotes(later, [{ kind: 'asked', at: at(5) }]);

    expect(await openIds(line)).toEqual([later, noted]);
  });

  it('does not move a running task when its notes are marked read', async () => {
    const line = await aLine();
    const older = await runningTask(line, 0);
    const newer = await runningTask(line, 10);

    await db
      .update(schema.taskNote)
      .set({ readAt: at(40) })
      .where(eq(schema.taskNote.taskId, older));

    expect(await openIds(line)).toEqual([newer, older]);
  });

  it('pages tasks whose requests were resolved by resolve time without skipping or repeating one', async () => {
    const line = await aLine();
    const resolvedAt = [5, 5, 3, 3, 1];
    const requests = await Promise.all(
      resolvedAt.map(async (minute, place) => {
        const taskId = await line.addTask({ stationId: line.work });

        await line.addRequest({
          taskId,
          openedAt: at(40 - place),
          resolvedAt: at(minute),
        });

        return taskId;
      }),
    );
    const inbox = inboxOf(line.workspaceId, line.teamId);
    const viewer = UserId.of(line.viewer);
    const seen: string[] = [];
    let before: string | null = null;

    do {
      const page: Awaited<ReturnType<typeof inbox.resolvedForWorkspaceMember>> =
        await inbox.resolvedForWorkspaceMember(
          'acme',
          viewer,
          pageAfter(before, 2),
        );

      seen.push(...page.items.map((each) => each.id));
      before = page.next ?? null;
    } while (nonEmpty(before));

    expect([...seen].sort()).toEqual([...requests].sort());
    expect(new Set(seen).size).toBe(requests.length);
    expect(
      seen.map((id) => resolvedAt[(requests as string[]).indexOf(id)]),
    ).toEqual(resolvedAt);
  });

  it('lists a task whose requests were all resolved once, at its last resolve, across pages', async () => {
    const line = await aLine();
    const many = await line.addTask({ stationId: line.work });
    const one = await line.addTask({ stationId: line.work });

    for (const minute of [1, 3, 5]) {
      await line.addRequest({
        taskId: many,
        openedAt: at(0),
        resolvedAt: at(minute),
      });
    }
    await line.addRequest({ taskId: one, openedAt: at(0), resolvedAt: at(4) });

    const inbox = inboxOf(line.workspaceId, line.teamId);
    const viewer = UserId.of(line.viewer);
    const seen: string[] = [];
    let before: string | null = null;

    do {
      const page: Awaited<ReturnType<typeof inbox.resolvedForWorkspaceMember>> =
        await inbox.resolvedForWorkspaceMember(
          'acme',
          viewer,
          pageAfter(before, 1),
        );

      seen.push(...page.items.map((each) => each.id));
      before = page.next ?? null;
    } while (nonEmpty(before));

    expect(seen).toEqual([many, one]);
  });

  // Everything of one kind, or of every kind, resolved at one instant, with one thing before it.
  const resolvedTogether = async (
    kinds: readonly ('conversation' | 'request' | 'notice' | 'chat')[],
    count: number,
  ) => {
    const line = await aLine();
    // An order of the database that goes by language would put these otherwise than the reader does.
    const idOf = (place: number) =>
      `${['a', 'B', '_', 'b', 'A', '-'][place % 6]}${place}_${randomUUID()}`;
    const added = async (
      kind: (typeof kinds)[number],
      place: number,
      minute: number,
    ): Promise<string> => {
      if (kind === 'conversation' || kind === 'request') {
        const taskId = await line.addTask({ stationId: line.work });

        await (kind === 'conversation'
          ? line.addNotes(taskId, [
              { kind: 'asked', at: at(0) },
              { kind: 'passed', at: at(minute) },
            ])
          : line.addRequest({
              taskId,
              openedAt: at(0),
              resolvedAt: at(minute),
            }));

        return `task:${taskId}`;
      }

      const id = idOf(place);
      const shared = {
        id,
        workspaceId: line.workspaceId,
        teamId: line.teamId,
        createdAt: at(0),
        resolvedAt: at(minute),
      };

      await (kind === 'notice'
        ? db.insert(schema.notice).values({
            ...shared,
            form: 'advice',
            subject: id,
            link: 'insights',
            linkLabel: 'Open Insights',
            headline: id,
            points: [],
          })
        : db.insert(schema.chat).values({
            ...shared,
            startedById: line.viewer,
            title: id,
            harness: 'claude-code',
          }));

      return `${kind}:${id}`;
    };
    const together = await Promise.all(
      kinds.flatMap((kind) =>
        Array.from({ length: count }, (_, place) => added(kind, place, 10)),
      ),
    );
    const before = await Promise.all(
      kinds.map((kind) => added(kind, count, 5)),
    );

    return { line, together, before };
  };

  const everyResolved = async (
    line: Awaited<ReturnType<typeof aLine>>,
    limit: number,
    from: string | null = null,
  ): Promise<readonly string[]> => {
    const inbox = inboxOf(line.workspaceId, line.teamId);
    const seen: string[] = [];
    const cursors = new Set<string>();
    let before: string | null = from;

    do {
      const page: Awaited<ReturnType<typeof inbox.resolvedForWorkspaceMember>> =
        await inbox.resolvedForWorkspaceMember(
          'acme',
          UserId.of(line.viewer),
          pageAfter(before, limit),
        );

      seen.push(...page.items.map((each) => `${each.kind}:${each.id}`));
      before = page.next ?? null;

      if (nonEmpty(before)) {
        expect(cursors, 'a page that leads back to itself').not.toContain(
          before,
        );
        cursors.add(before);
      }
    } while (nonEmpty(before));

    return seen;
  };

  it.each([
    [['notice'], 3, 1],
    [['chat'], 3, 1],
    [['request'], 3, 1],
    [['conversation'], 3, 1],
    [['notice'], 7, 2],
    [['conversation', 'request', 'notice', 'chat'], 3, 1],
    [['conversation', 'request', 'notice', 'chat'], 4, 3],
  ] as const)(
    'reads past everything that was resolved at one instant: %j, %i each, pages of %i',
    async (kinds, count, limit) => {
      const { line, together, before } = await resolvedTogether(kinds, count);
      const seen = await everyResolved(line, limit);

      expect([...seen].sort()).toEqual([...together, ...before].sort());
      expect(seen.slice(together.length).sort()).toEqual([...before].sort());
    },
    60_000,
  );

  it('keeps the order where one task was resolved more often than a page reads', async () => {
    const line = await aLine();
    const often = await line.addTask({ stationId: line.work });
    const once = await line.addTask({ stationId: line.work });
    const passed = (minutes: readonly number[]) =>
      minutes.flatMap((minute) => [
        { kind: 'asked' as const, at: at(minute - 1) },
        { kind: 'passed' as const, at: at(minute) },
      ]);

    await line.addNotes(often, passed([14, 16, 18, 20]));
    await line.addNotes(once, passed([12]));

    const notices = await Promise.all(
      [10, 8, 6].map(async (minute) => {
        const id = randomUUID();

        await db.insert(schema.notice).values({
          id,
          workspaceId: line.workspaceId,
          teamId: line.teamId,
          form: 'advice',
          subject: id,
          link: 'insights',
          linkLabel: 'Open Insights',
          headline: id,
          points: [],
          createdAt: at(0),
          resolvedAt: at(minute),
        });

        return `notice:${id}`;
      }),
    );

    expect(await everyResolved(line, 1)).toEqual([
      `task:${often}`,
      `task:${once}`,
      ...notices,
    ]);
  });

  it('goes on from a cursor that names only an instant, as Spotlight gave them out before', async () => {
    const { line, together, before } = await resolvedTogether(['notice'], 3);
    const from = encodeCursor({ key: sortableTimeOf(at(10)), id: '' });

    expect([...(await everyResolved(line, 1, from))].sort()).toEqual(
      [...together, ...before].sort(),
    );
  });

  it('puts a task whose request reopened at the top of Open', async () => {
    const line = await aLine();
    const keptTask = await line.addTask({ stationId: line.work });
    const reopenedTask = await line.addTask({ stationId: line.work });

    await line.addRequest({ taskId: keptTask, openedAt: at(10) });
    const reopened = await line.addRequest({
      taskId: reopenedTask,
      openedAt: at(1),
      resolvedAt: at(2),
    });

    expect(await openIds(line)).toEqual([keptTask]);

    await db
      .update(schema.inboxRequest)
      .set({ openedAt: at(30), resolvedAt: null })
      .where(eq(schema.inboxRequest.id, reopened));

    expect(await openIds(line)).toEqual([reopenedTask, keptTask]);
  });

  it('moves a task to the top when something new arrives on it, as one entry that counts each part', async () => {
    const line = await aLine();
    const requested = await line.addTask({ stationId: line.work });
    const asked = await line.addTask({ stationId: line.work });

    await line.addNotes(requested, [
      { kind: 'asked', at: at(0), unseen: true },
    ]);
    await line.addRequest({ taskId: requested, openedAt: at(1) });
    await line.addRequest({ taskId: requested, openedAt: at(2) });
    await line.addNotes(asked, [{ kind: 'asked', at: at(10) }]);

    expect(await openIds(line)).toEqual([asked, requested]);

    await line.addRequest({ taskId: requested, openedAt: at(20) });

    const open = await inboxOf(
      line.workspaceId,
      line.teamId,
    ).openForWorkspaceMember('acme', UserId.of(line.viewer));

    expect(open.map((each) => each.id)).toEqual([requested, asked]);
    expect(taskOf(firstOf(open))).toMatchObject({
      unreadCount: 4,
      conversationId: `${requested}:0`,
    });
    expect(taskOf(firstOf(open))?.parts).toHaveLength(4);
  });

  it('keeps a resolved conversation open while its ask is unseen, but not on a finished task', async () => {
    const line = await aLine();
    const unseen = await line.addTask({ stationId: line.work });
    const finished = await line.addTask({
      stationId: line.completed,
      finishedAt: at(9),
    });
    const seen = await line.addTask({ stationId: line.work });

    await line.addNotes(unseen, [
      { kind: 'asked', at: at(0), unseen: true },
      { kind: 'answered', at: at(1) },
      { kind: 'passed', at: at(2) },
    ]);
    await line.addNotes(finished, [
      { kind: 'asked', at: at(3), unseen: true },
      { kind: 'passed', at: at(4) },
    ]);
    await line.addNotes(seen, [
      { kind: 'asked', at: at(5) },
      { kind: 'passed', at: at(6) },
    ]);

    const open = await inboxOf(
      line.workspaceId,
      line.teamId,
    ).openForWorkspaceMember('acme', UserId.of(line.viewer));

    expect(open.map((each) => each.id)).toEqual([unseen]);
    expect(open[0]).toMatchObject({
      resolved: true,
      unread: true,
      section: 'open',
    });
    expect(taskOf(firstOf(open))?.lastNote?.body).toBe('passed 2');
  });

  it('reads past station passes that close no conversation, and counts only the last close of a reopened one', async () => {
    const line = await aLine();
    const asked = await line.addTask({ stationId: line.work });
    const passedOn = await line.addTask({ stationId: line.work });

    await line.addNotes(asked, [
      { kind: 'asked', at: at(0) },
      { kind: 'passed', at: at(1) },
      { kind: 'reopened', at: at(2) },
      { kind: 'passed', at: at(3) },
    ]);
    await line.addNotes(
      passedOn,
      Array.from({ length: 15 }, (_, minute) => ({
        kind: 'passed' as const,
        at: at(10 + minute),
      })),
    );

    const resolved = await inboxOf(
      line.workspaceId,
      line.teamId,
    ).resolvedForWorkspaceMember(
      'acme',
      UserId.of(line.viewer),
      pageAfter(null, 1),
    );

    expect(resolved.items.map((each) => each.id)).toEqual([asked]);
    expect(taskOf(firstOf(resolved.items))?.lastNote?.body).toBe('passed 3');
    expect(resolved.next).toBeNull();
  });

  it('lets a person reopen only a task with nothing open, whose last conversation a person resolved', async () => {
    const line = await aLine();
    const resolved = await line.addTask({ stationId: line.work });
    const followed = await line.addTask({ stationId: line.work });

    await line.addNotes(resolved, [
      { kind: 'asked', at: at(0) },
      { kind: 'passed', at: at(1), form: 'resolved' },
    ]);
    await line.addNotes(followed, [
      { kind: 'asked', at: at(2) },
      { kind: 'passed', at: at(3), form: 'resolved' },
      { kind: 'asked', at: at(4) },
    ]);

    const inbox = inboxOf(line.workspaceId, line.teamId);
    const page = await inbox.resolvedForWorkspaceMember(
      'acme',
      UserId.of(line.viewer),
      pageAfter(null, 10),
    );
    const open = await inbox.openForWorkspaceMember(
      'acme',
      UserId.of(line.viewer),
    );

    expect(
      page.items.map((each) => ({
        id: each.id,
        section: each.section,
        reopenable: each.reopenable,
      })),
    ).toEqual([{ id: resolved, section: 'resolved', reopenable: true }]);
    expect(open.find((each) => each.id === followed)).toMatchObject({
      reopenable: false,
    });
  });

  it('refuses a cursor it did not give', async () => {
    const line = await aLine();
    const rankCursor = Buffer.from(JSON.stringify(['a0', 'task_1'])).toString(
      'base64url',
    );

    for (const before of ['not-a-cursor', rankCursor]) {
      await expect(
        inboxOf(line.workspaceId, line.teamId).resolvedForWorkspaceMember(
          'acme',
          UserId.of(line.viewer),
          pageAfter(before, 1),
        ),
      ).rejects.toThrow(InvalidPageCursorError);
    }
  });

  it('opens a resolved conversation by its id, with every note', async () => {
    const line = await aLine();
    const taskId = await line.addTask({ stationId: line.work });

    await line.addNotes(taskId, [
      { kind: 'asked', at: at(0) },
      { kind: 'answered', at: at(1) },
      { kind: 'passed', at: at(2) },
    ]);

    const found = await inboxOf(
      line.workspaceId,
      line.teamId,
    ).itemForWorkspaceMember('acme', UserId.of(line.viewer), `${taskId}:0`);

    expect(found?.resolved).toBe(true);
    expect(found?.notes.map((each) => each.body)).toEqual([
      'asked 0',
      'answered 1',
      'passed 2',
    ]);
  });

  it('opens a task by its id, or by the id of a request on it', async () => {
    const line = await aLine();
    const taskId = await line.addTask({ stationId: line.work });

    await line.addNotes(taskId, [{ kind: 'asked', at: at(0) }]);
    const requestId = await line.addRequest({ taskId, openedAt: at(1) });
    const inbox = inboxOf(line.workspaceId, line.teamId);
    const viewer = UserId.of(line.viewer);

    for (const id of [taskId, requestId, `${taskId}:0`]) {
      expect(
        await inbox.itemForWorkspaceMember('acme', viewer, id),
      ).toMatchObject({
        id: taskId,
        conversationId: `${taskId}:0`,
        notes: [{ body: 'asked 0' }],
      });
    }
  });

  it('opens a conversation only for the person the task is assigned to, as the lists do', async () => {
    const line = await aLine();
    const taskId = await line.addTask({ stationId: line.work });

    await line.addNotes(taskId, [{ kind: 'asked', at: at(0) }]);

    expect(
      await inboxOf(line.workspaceId, line.teamId).itemForWorkspaceMember(
        'acme',
        UserId.of(`someone-else-${randomUUID()}`),
        `${taskId}:0`,
      ),
    ).toBeNull();
  });
});

describe('the board, open and completed', () => {
  it('lists the open tasks and pages the completed ones in board order', async () => {
    const line = await aLine();
    const working = await line.addTask({ stationId: line.work });
    const done = [
      await line.addTask({ stationId: line.completed, rank: 'a' }),
      await line.addTask({ stationId: line.completed, rank: 'b' }),
      await line.addTask({ stationId: line.completed, rank: 'c' }),
    ];
    await line.addNotes(working, [
      { kind: 'asked', at: at(0) },
      { kind: 'answered', at: at(1) },
    ]);

    const board = boardOf(line.workspaceId);
    const team = TeamId.of(line.teamId);
    const viewer = UserId.of(line.viewer);

    const open = await board.listForTeamMember(team, viewer, {
      state: 'board',
      search: null,
    });
    const first = await board.listForTeamMember(team, viewer, {
      state: 'completed-station',
      lineId: null,
      search: null,
      page: pageAfter(null, 2),
    });
    const second = await board.listForTeamMember(team, viewer, {
      state: 'completed-station',
      lineId: null,
      search: null,
      page: pageAfter(first.next ?? null, 2),
    });

    expect(open.items.map((each) => each.id)).toEqual([working]);
    expect(open.items[0]?.note?.body).toBe('answered 1');
    expect(first.items.map((each) => each.id)).toEqual(done.slice(0, 2));
    expect(second.items.map((each) => each.id)).toEqual(done.slice(2));
    expect(second.next).toBeNull();
  });

  it('finds the open and the completed tasks whose title or description holds each word', async () => {
    const line = await aLine();
    const scaffold = await line.addTask({
      stationId: line.completed,
      title: 'Scaffold the API',
      description: 'Store rows with better-sqlite3.',
    });
    const incidents = await line.addTask({
      stationId: line.work,
      title: 'List incidents',
      description: 'Read them with BETTER-SQLITE3.',
    });
    await line.addTask({
      stationId: line.completed,
      title: 'Scaffold the web',
    });
    await line.addTask({ stationId: line.work, title: '100% done_ish' });

    const board = boardOf(line.workspaceId);
    const team = TeamId.of(line.teamId);
    const viewer = UserId.of(line.viewer);

    const completed = await board.listForTeamMember(team, viewer, {
      state: 'completed-station',
      lineId: null,
      search: SearchWords.of('scaffold SQLITE'),
      page: pageAfter(null, 10),
    });
    const open = await board.listForTeamMember(team, viewer, {
      state: 'board',
      search: SearchWords.of('better-sqlite3'),
    });
    const literal = await board.listForTeamMember(team, viewer, {
      state: 'board',
      search: SearchWords.of('0%_'),
    });

    expect(completed.items.map((each) => each.id)).toEqual([scaffold]);
    expect(open.items.map((each) => each.id)).toEqual([incidents]);
    expect(literal.items).toEqual([]);
  });
});

const runOn = async (
  line: Awaited<ReturnType<typeof aLine>>,
  taskId: string,
  runId: string,
  minute: number,
) => {
  await insertRuns(db, [
    {
      id: runId,
      workspaceId: line.workspaceId,
      harness: 'dev',
      ...requestedByTask(taskId, { teamId: line.teamId }),
      state: 'completed' as const,
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: ['done'], noteLimit: 0 },
        resume: {},
      },
      createdAt: at(minute),
      endedAt: at(minute),
      exitCode: 0,
    },
  ]);
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      taskId,
      stationId: line.work,
      orderedAt: at(minute),
    }),
  );
};

describe('the runs of a team', () => {
  it('pages the runs newest first and reads one by id', async () => {
    const line = await aLine();
    const taskId = await line.addTask({ stationId: line.work });
    const runIds = [randomUUID(), randomUUID(), randomUUID()];

    await insertRuns(
      db,
      runIds.map((id, minute) => ({
        id,
        workspaceId: line.workspaceId,
        harness: 'dev',
        ...requestedByTask(taskId, { teamId: line.teamId }),
        state: 'completed' as const,
        spec: {
          command: { executable: 'sh', args: [] },
          briefing: 'Fix the queue.',
          handover: { options: ['done'], noteLimit: 0 },
          resume: {},
        },
        createdAt: at(minute),
        endedAt: at(minute),
        exitCode: 0,
      })),
    );
    await db.insert(schema.dispatch).values(
      runIds.map((runId, minute) =>
        aDispatch({
          runId,
          workspaceId: line.workspaceId,
          teamId: line.teamId,
          taskId,
          stationId: line.work,
          orderedAt: at(minute),
        }),
      ),
    );

    const facts = runFactsOver(db);
    const runs = new DrizzleRunReader(
      db,
      partial<PersonReaderPort>({ findMany: async () => new Map() }),
      facts,
      facts,
    );
    const team = TeamId.of(line.teamId);

    const first = await runs.listForTeam(team, pageAfter(null, 2), null);
    const second = await runs.listForTeam(team, pageAfter(first.next, 2), null);
    const one = await runs.findForTeam(team, RunId.of(runIds[0]));

    expect(first.items.map((each) => each.id)).toEqual([runIds[2], runIds[1]]);
    expect(second.items.map((each) => each.id)).toEqual([runIds[0]]);
    expect(second.next).toBeNull();
    expect(one?.id).toBe(runIds[0]);
  });

  it('finds the runs whose task title holds each word, or whose id begins with it', async () => {
    const line = await aLine();
    const channels = await line.addTask({
      stationId: line.work,
      title: 'web: team Channels page',
    });
    const queue = await line.addTask({
      stationId: line.work,
      title: 'Fix the queue',
    });
    const [onChannels, onQueue] = [randomUUID(), randomUUID()];
    await runOn(line, channels, onChannels, 1);
    await runOn(line, queue, onQueue, 2);

    const facts = runFactsOver(db);
    const runs = new DrizzleRunReader(
      db,
      partial<PersonReaderPort>({ findMany: async () => new Map() }),
      facts,
      facts,
    );
    const team = TeamId.of(line.teamId);
    const found = async (search: string) =>
      (
        await runs.listForTeam(
          team,
          pageAfter(null, 10),
          SearchWords.of(search),
        )
      ).items.map((each) => each.id);

    expect(await found('CHANNELS page')).toEqual([onChannels]);
    expect(await found(onQueue.slice(0, 8))).toEqual([onQueue]);
    expect(await found(onQueue.slice(4, 12))).toEqual([]);
    expect(await found('channels queue')).toEqual([]);
  });
});
