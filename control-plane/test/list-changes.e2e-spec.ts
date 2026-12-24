import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { itemAt } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { TaskResponseDto } from '@work/presentation/http/dto/task.response.dto';
import fc from 'fast-check';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { agentStationOn } from './support/agent-station';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { createTeam } from './support/team';

interface Identified {
  readonly id: string;
}

interface RunSummary extends Identified {
  readonly startedAt: string;
}

interface ChatSummary extends Identified {
  readonly updatedAt: string;
}

interface Changes<T> {
  readonly whole: boolean;
  readonly items: readonly T[];
  readonly removed: readonly string[];
  readonly next: string | null;
  readonly position: string;
}

interface Held<T> {
  readonly byId: ReadonlyMap<string, T>;
  readonly position: string;
}

interface InboxItem {
  readonly subject: string;
  readonly at: string;
  readonly entry: Identified;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let build: string;

const owner = () => team.owner.value;
const teamPath = () => `/api/teams/${team.teamId.value}`;
const inboxPath = () => `/api/workspaces/${team.slug}/inbox`;
const linePath = () => `${teamPath()}/lines/${team.line.id.value}`;

const read = async <T>(path: string, query: object = {}): Promise<T> =>
  bodyOf<T>(
    await served(app)
      .get(path)
      .query(query)
      .set(TEST_USER_HEADER, owner())
      .expect(200),
  );

const post = (path: string, body: object = {}) =>
  served(app).post(path).set(TEST_USER_HEADER, owner()).send(body);

const changesAt = <T>(path: string, since: string | null) =>
  read<Changes<T>>(path, since === null ? {} : { since });

const applied = <T>(
  held: Held<T> | null,
  got: Changes<T>,
  idOf: (item: T) => string,
): Held<T> => {
  const byId = new Map(got.whole ? [] : held?.byId);

  for (const id of got.removed) {
    byId.delete(id);
  }

  for (const each of got.items) {
    byId.set(idOf(each), each);
  }

  return { byId, position: got.position };
};

const reader = <T>(path: string, idOf: (item: T) => string) => {
  let held: Held<T> | null = null;
  let onlyChanged = 0;

  return {
    catchUp: async () => {
      const got = await changesAt<T>(path, held?.position ?? null);
      onlyChanged += got.whole ? 0 : 1;
      held = applied(held, got, idOf);
    },
    items: () => [...(held?.byId.values() ?? [])],
    onlyChanged: () => onlyChanged,
  };
};

const textOrder = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

const newestFirst = <T extends Identified>(
  items: readonly T[],
  timeOf: (item: T) => string,
): T[] =>
  [...items].sort(
    (a, b) => textOrder(timeOf(b), timeOf(a)) || textOrder(b.id, a.id),
  );

const inInboxOrder = (items: readonly InboxItem[]): InboxItem[] =>
  [...items].sort(
    (a, b) => textOrder(b.at, a.at) || textOrder(a.subject, b.subject),
  );

const runsOf = () =>
  reader<RunSummary>(`${teamPath()}/run-changes`, ({ id }) => id);
const chatsOf = () =>
  reader<ChatSummary>(`${teamPath()}/chats/changes`, ({ id }) => id);
const inboxOf = () =>
  reader<InboxItem>(`${inboxPath()}/changes`, ({ subject }) => subject);

const wholeRuns = async () =>
  (await read<{ items: Identified[] }>(`${teamPath()}/runs`)).items;
const wholeChats = async () =>
  (await read<{ items: Identified[] }>(`${teamPath()}/chats`)).items;
const wholeInbox = async () =>
  (await read<{ items: Identified[] }>(inboxPath())).items;

const taskAt = async (
  stationId: string,
  title = 'Drain the queue',
): Promise<TaskResponseDto> =>
  bodyOf<TaskResponseDto>(
    await post(`${linePath()}/stations/${stationId}/tasks`, { title }).expect(
      201,
    ),
  );

const boardTasks = async () =>
  (await read<{ items: TaskResponseDto[] }>(`${teamPath()}/tasks`)).items;

const chatStarted = async (): Promise<string> =>
  bodyOf<Identified>(
    await post(`${teamPath()}/chats`, {
      harness: 'claude-code',
      body: 'Why do retries fail?',
    }).expect(201),
  ).id;

const noticeRaised = async (): Promise<string> => {
  const id = randomUUID();

  await app.get(DrizzleNoticeRepository).add(
    Notice.create({
      id: NoticeId.of(id),
      workspaceId: WorkspaceId.of(team.workspaceId.value),
      teamId: TeamId.of(team.teamId.value),
      addressee: UserId.of(owner()),
      form: 'ended',
      subject: NoticeSubject.of(`subject ${id}`),
      link: NoticeLink.of({ path: 'lines/line_1', label: 'Open the line' }),
      externalLink: null,
      wording: NoticeWording.of({
        headline: 'The search stalled',
        points: ['Fix the claims.'],
      }),
      autoResolve: false,
      causeSince: null,
      at: new Date(),
    }),
  );

  return id;
};

// A change is listed from its commit on and gets its number a moment later, so a reader that asked in between is told of it twice.
const changesNumbered = () =>
  eventually(
    async () => (await db.select().from(schema.livePendingNotice)).length === 0,
  );

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

const newTeam = async (): Promise<void> => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `lists-${randomUUID().slice(0, 8)}`,
  );
  build = await agentStationOn(db, team);
};

beforeEach(newTeam);

afterAll(async () => {
  await app.close();
});

const KINDS = [
  'start task',
  'park task',
  'assign task',
  'delete task',
  'start chat',
  'write in chat',
  'read chat',
  'resolve chat',
  'reopen chat',
  'raise notice',
  'resolve notice',
  'reopen notice',
] as const;

const step = fc.record({
  kind: fc.constantFrom(...KINDS),
  at: fc.nat({ max: 5 }),
});

const taken = async (
  { kind, at }: { readonly kind: (typeof KINDS)[number]; readonly at: number },
  made: { readonly chats: string[]; readonly notices: string[] },
): Promise<void> => {
  const picked = <T>(from: readonly T[]) =>
    itemAt(from, at % Math.max(from.length, 1));
  const task = kind.endsWith('task') ? picked(await boardTasks()) : undefined;
  const chat = picked(made.chats);
  const notice = picked(made.notices);

  switch (kind) {
    case 'start task':
      await taskAt(build);
      return;
    case 'start chat':
      made.chats.push(await chatStarted());
      return;
    case 'raise notice':
      made.notices.push(await noticeRaised());
      return;
    case 'park task':
      if (task) {
        await post(`${linePath()}/tasks/${task.id}/move`, {
          stationId: team.stationId.value,
          afterTaskId: null,
          revision: task.revision,
        });
      }
      return;
    case 'assign task':
      if (task) {
        await served(app)
          .put(`${teamPath()}/tasks/${task.id}/assignee`)
          .set(TEST_USER_HEADER, owner())
          .send({ assigneeId: at % 2 === 0 ? null : owner() });
      }
      return;
    case 'delete task':
      if (task) {
        await served(app)
          .delete(`${teamPath()}/tasks/${task.id}`)
          .set(TEST_USER_HEADER, owner());
      }
      return;
    case 'write in chat':
      if (chat !== undefined) {
        await post(`${teamPath()}/chats/${chat}/messages`, {
          body: 'Any news?',
        });
      }
      return;
    case 'read chat':
    case 'resolve chat':
    case 'reopen chat':
      if (chat !== undefined) {
        await post(`${inboxPath()}/chats/${chat}/${kind.split(' ')[0]}`);
      }
      return;
    case 'resolve notice':
    case 'reopen notice':
      if (notice !== undefined) {
        await post(`${inboxPath()}/notices/${notice}/${kind.split(' ')[0]}`);
      }
  }
};

describe('the changes of the inbox, the runs and the chats', () => {
  it('keep readers that apply only the changes equal to readers of the whole lists', async () => {
    let onlyChanged = 0;
    let shown = 0;

    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 4, maxLength: 10 }),
        async (steps) => {
          await newTeam();
          const made = { chats: [], notices: [] };
          const [runs, chats, inbox] = [runsOf(), chatsOf(), inboxOf()];
          const caughtUp = async () => {
            await Promise.all([
              runs.catchUp(),
              chats.catchUp(),
              inbox.catchUp(),
            ]);
          };
          await caughtUp();

          for (const each of steps) {
            await taken(each, made);
            await caughtUp();
          }

          // Subscribers write after the request ends, so the readers agree once those writes are done.
          await vi.waitFor(
            async () => {
              await caughtUp();
              expect(newestFirst(runs.items(), (run) => run.startedAt)).toEqual(
                await wholeRuns(),
              );
              expect(
                newestFirst(chats.items(), (chat) => chat.updatedAt),
              ).toEqual(await wholeChats());
              expect(
                inInboxOrder(inbox.items()).map((each) => each.entry),
              ).toEqual(await wholeInbox());
            },
            { timeout: 8_000, interval: 50 },
          );
          onlyChanged +=
            runs.onlyChanged() + chats.onlyChanged() + inbox.onlyChanged();
          shown += runs.items().length + inbox.items().length;
        },
      ),
      { numRuns: 20 },
    );

    expect(onlyChanged).toBeGreaterThan(30);
    expect(shown).toBeGreaterThan(10);
  }, 180_000);

  it('are empty when nothing changed', async () => {
    await noticeRaised();
    await changesNumbered();
    const start = await changesAt(`${inboxPath()}/changes`, null);

    expect(
      await changesAt(`${inboxPath()}/changes`, start.position),
    ).toMatchObject({ whole: false, items: [], removed: [] });
  });

  it('take a resolved notice out of the inbox', async () => {
    const id = await noticeRaised();
    const start = await changesAt(`${inboxPath()}/changes`, null);
    await post(`${inboxPath()}/notices/${id}/resolve`).expect((response) =>
      expect(response.status).toBeLessThan(300),
    );

    expect(
      await changesAt(`${inboxPath()}/changes`, start.position),
    ).toMatchObject({ whole: false, items: [], removed: [`notice:${id}`] });
  });

  it('are the whole inbox after the person joined another team', async () => {
    const start = await changesAt(`${inboxPath()}/changes`, null);
    const teamId = randomUUID();
    await db.insert(schema.team).values({
      id: teamId,
      workspaceId: team.workspaceId.value,
      key: 'web',
      name: 'Web',
      origin: 'configuration',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId,
      userId: owner(),
    });

    expect(
      (await changesAt(`${inboxPath()}/changes`, start.position)).whole,
    ).toBe(true);
  });
});
