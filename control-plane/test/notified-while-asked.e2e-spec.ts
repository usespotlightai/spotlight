import { randomUUID } from 'node:crypto';

import {
  TEAM_JOIN_DATES,
  type TeamJoinDatesPort,
} from '@identity/application/ports/team-join-dates.port';
import type { INestApplication } from '@nestjs/common';
import {
  WEB_PUSH,
  type WebPushPort,
} from '@notifications/application/ports/web-push.port';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  INBOX_REQUESTS,
  type InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import {
  NOTICES,
  type NoticesPort,
} from '@work/application/ports/notices.port';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { Hold } from '@work/domain/entities/hold.entity';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf, parsedAs } from './support/body';
import { allDelivered } from './support/event-deliveries';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const KEYS = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };

interface Entry {
  readonly kind: string;
  readonly id: string;
  readonly taskId?: string;
  readonly conversationId?: string | null;
  readonly headline?: string;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

// What happens while the push service has not answered the first push of a title to a browser. It then answers 503.
const meanwhile = new Map<string, () => Promise<void>>();

const pushOf = (endpoint: string, title: string): string =>
  `${title} to ${endpoint}`;

const sent: string[] = [];

const texts: { readonly pushed: string; readonly body: string | null }[] = [];

const textsOf = (title: string, endpoint: string): readonly (string | null)[] =>
  texts
    .filter(({ pushed }) => pushed === pushOf(endpoint, title))
    .map(({ body }) => body);

const push: WebPushPort = {
  publicKey: 'key',
  send: async ({ endpoint }, payload) => {
    const { title, body } = parsedAs<{
      readonly title: string;
      readonly body: string | null;
    }>(payload);
    const pushed = pushOf(endpoint, title);
    const change = meanwhile.get(pushed);

    sent.push(pushed);
    texts.push({ pushed, body });

    if (change) {
      meanwhile.delete(pushed);
      await change();
      throw new Error('The push service answered 503');
    }

    return 'delivered';
  },
};

const turnsOn = async (person: UserId, endpoint: string): Promise<void> => {
  await served(app)
    .put('/api/me/push-subscriptions')
    .set(TEST_USER_HEADER, person.value)
    .send({ endpoint, keys: KEYS })
    .expect(204);
};

interface Seat {
  readonly person: UserId;
  readonly endpoint: string;
}

const member = async (): Promise<Seat> => {
  const id = randomUUID();
  const person = UserId.of(id);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${id}`;

  await db
    .insert(schema.user)
    .values({ id, name: 'Ben', email: `${id}@example.com` });
  await db.insert(schema.workspaceMember).values({
    workspaceId: team.workspaceId.value,
    userId: id,
    role: 'member',
  });
  await db.insert(schema.teamMember).values({
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    userId: id,
  });
  await turnsOn(person, endpoint);

  return { person, endpoint };
};

const questionOf = (body: string, at: Date) => ({
  line: team.line,
  body: TaskNoteBody.of(body),
  at,
  voice: Voice.station(),
});

const taskTitled = (title: string, now: Date): Task =>
  Task.add({
    line: team.line,
    at: team.stationId,
    title: TaskTitle.of(title),
    rank: TaskRank.of(randomUUID().replaceAll('-', '')),
    now,
    newId: () => randomUUID(),
  });

const storedTask = async (title: string): Promise<Task> => {
  const task = taskTitled(title, new Date());

  await app.get(DrizzleTaskRepository).add(task);

  return task;
};

const asked = async (
  title: string,
  openedBy: UserId | null = null,
): Promise<string> => {
  const now = new Date();
  const task = taskTitled(title, now).askedAbout(
    questionOf('Which region does the alert come from?', now),
    null,
  );

  await app
    .get(DrizzleTaskRepository)
    .add(openedBy ? task.read(NotePosition.of(0), now, openedBy) : task);

  return task.id.value;
};

// In one write, so that no count sees what is in between.
const changedAtOnce = async (
  taskId: string,
  change: (task: Task) => Task,
): Promise<void> => {
  const tasks = app.get(DrizzleTaskRepository);
  const task = await tasks.find(TaskId.of(taskId));

  if (!task) {
    throw new Error('The task is not there');
  }

  await tasks.save(change(task));
};

const askedOnceMore = (task: Task): Task =>
  task.askedAbout(
    questionOf('And which account?', new Date()),
    task.currentRunId,
  );

const failedIn =
  (hook: string) =>
  (task: Task): Task =>
    task.failed(
      TaskFailure.fromHook(hook, 'loop'),
      questionOf(`The hook ${hook} ran in a loop.`, new Date()),
      null,
      team.line,
    );

const hookFailed = failedIn('notify');

const answeredByTheLine = (task: Task): Task => {
  const answered = task.reactTo(
    {
      kind: 'answers',
      to: NotePosition.of(0),
      aside: null,
      line: team.line,
      body: TaskNoteBody.of('The checks passed.'),
      anchor: null,
    },
    {
      at: new Date(),
      voice: Voice.station(),
      fromOutside: false,
      members: TeamMembers.of([team.owner]),
      attachments: [],
      ranksAtDestination: [],
    },
  );

  if (!answered) {
    throw new Error('The line did not answer');
  }

  return answered;
};

const givenTo = async (
  person: UserId | null,
  taskId: string,
): Promise<void> => {
  await served(app)
    .put(`/api/teams/${team.teamId.value}/tasks/${taskId}/assignee`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ assigneeId: person?.value ?? null })
    .expect((answer) => expect(answer.status).toBeLessThan(300));
};

// The person has written in the task, which a colleague has now, and the colleague is asked. So the person only follows it.
const askedOfAColleague = async (
  { person }: Seat,
  taskId: string,
): Promise<void> => {
  await onConversation(person, taskId, 'answer');
  await changedAtOnce(taskId, (task) =>
    askedOnceMore(task).assign(team.owner, TeamMembers.of([team.owner])),
  );
};

const suspensionOf = (person: UserId): string =>
  `/api/workspaces/${team.slug}/members/${person.value}/suspension`;

const suspended = async (person: UserId): Promise<void> => {
  await served(app)
    .put(suspensionOf(person))
    .set(TEST_USER_HEADER, team.owner.value)
    .expect(204);
};

// The person has the task, which asked so long ago, or not yet.
const askedOf = async (
  person: UserId,
  title: string,
  ago: number | null,
): Promise<string> => {
  const at = new Date(Date.now() - (ago ?? 0));
  const task = taskTitled(title, at).assign(person, TeamMembers.of([person]));

  await app
    .get(DrizzleTaskRepository)
    .add(
      ago === null
        ? task
        : task.askedAbout(
            questionOf('Which region does the alert come from?', at),
            null,
          ),
    );

  return task.id.value;
};

// The person holds the task, and is asked about it since.
const askedOnHold = async (person: UserId, title: string): Promise<string> => {
  const now = new Date();
  const task = taskTitled(title, now).assign(person, TeamMembers.of([person]));
  const held = Task.rehydrate({
    ...task,
    notes: [
      TaskNote.of({
        ...questionOf('Use a bounded queue.', now),
        voice: Voice.person(person),
        position: NotePosition.of(0),
        station: null,
        stationId: team.stationId,
        kind: 'passed',
        form: 'held',
      }),
    ],
    holds: [
      Hold.start({
        id: HoldId.of(randomUUID()),
        by: person,
        stationId: team.stationId,
        from: null,
        at: now,
      }),
    ],
  });

  await app
    .get(DrizzleTaskRepository)
    .add(
      held.askedAbout(
        questionOf('Which region does the alert come from?', now),
        null,
      ),
    );

  return task.id.value;
};

const noticed = (title: string, addressee: UserId) =>
  app.get<NoticesPort>(NOTICES).create({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    addressee,
    form: 'advice',
    autoResolve: false,
    subject: title,
    link: 'insights',
    linkLabel: 'Open Insights',
    externalLink: null,
    headline: title,
    points: ['The pass rate fell by 12 points.'],
  });

const inboxOf = async (viewer: UserId): Promise<readonly Entry[]> =>
  bodyOf<{ readonly items: Entry[] }>(
    await served(app)
      .get(`/api/workspaces/${team.slug}/inbox`)
      .set(TEST_USER_HEADER, viewer.value)
      .expect(200),
  ).items;

const entryOf = async (
  viewer: UserId,
  of: (entry: Entry) => boolean,
): Promise<Entry> => {
  const entry = (await inboxOf(viewer)).find(of);

  if (!entry) {
    throw new Error('It is not in the inbox');
  }

  return entry;
};

const onConversation = async (
  viewer: UserId,
  taskId: string,
  what: 'answer' | 'resolve' | 'read',
): Promise<void> => {
  const { conversationId } = await entryOf(
    viewer,
    (each) => each.taskId === taskId,
  );

  await putTo(viewer, conversationId ?? '', what);
};

const putTo = async (
  viewer: UserId,
  conversationId: string,
  what: 'answer' | 'resolve' | 'read' | 'reopen',
): Promise<void> => {
  await served(app)
    .post(`/api/workspaces/${team.slug}/inbox/${conversationId}/${what}`)
    .set(TEST_USER_HEADER, viewer.value)
    .send(what === 'answer' ? { body: 'From eu-west-1.' } : undefined)
    .expect(204);
};

// Nothing that happened so far waits to be counted or told.
const recounted = () =>
  eventually(async () => {
    const heard = await allDelivered(db, [
      'notifications.recount-inbox-arrivals',
    ]);
    const [ledger] = await db
      .select({ requestedAt: schema.arrivalLedger.recountRequestedAt })
      .from(schema.arrivalLedger)
      .where(eq(schema.arrivalLedger.workspaceId, team.workspaceId.value));

    return (
      heard &&
      ledger.requestedAt === null &&
      (await allDelivered(db, ['notifications.push-arrived-item']))
    );
  }, 60_000);

// How often the browser gets the title, once no push waits to be tried again.
const timesPushed = async (
  title: string,
  endpoint: string,
): Promise<number> => {
  const pushed = pushOf(endpoint, title);

  await eventually(
    async () =>
      sent.includes(pushed) &&
      (await allDelivered(db, [
        'notifications.recount-inbox-arrivals',
        'notifications.push-arrived-item',
      ])),
    60_000,
  );

  return sent.filter((each) => each === pushed).length;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(WEB_PUSH).useValue(push),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `asked-${randomUUID().slice(0, 8)}`,
  );
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a push that is tried again', { timeout: 120_000 }, () => {
  it('goes out again while the question still waits for the person', async () => {
    const ben = await member();
    meanwhile.set(pushOf(ben.endpoint, 'Still asked'), async () => {});

    await asked('Still asked');

    expect(await timesPushed('Still asked', ben.endpoint)).toBe(2);
  });

  it('goes out again when a colleague opens the question without an answer', async () => {
    const ben = await member();
    const title = 'Opened by a colleague';
    let opened = false;
    const task = asked(title);
    meanwhile.set(pushOf(ben.endpoint, title), async () => {
      await onConversation(team.owner, await task, 'read');
      opened = true;
    });

    await task;

    expect(await timesPushed(title, ben.endpoint)).toBe(2);
    expect(opened).toBe(true);
  });

  it('tells the others of a question that somebody opened before it was counted', async () => {
    const [ben, cy] = [await member(), await member()];
    const title = 'Opened at once';

    await asked(title, cy.person);

    expect(await timesPushed(title, ben.endpoint)).toBe(1);
    expect(sent).not.toContain(pushOf(cy.endpoint, title));
  });

  it('tells somebody whose name an older server left on the read of a colleague', async () => {
    const cy = await member();
    const title = 'Read by an older server';

    await app.get(DrizzleContext).inTransaction(async () => {
      const taskId = await asked(title, cy.person);

      await app
        .get(DrizzleContext)
        .db.update(schema.taskNote)
        .set({ readAt: new Date(Date.now() + 1_000) })
        .where(eq(schema.taskNote.taskId, taskId));
    });

    expect(await timesPushed(title, cy.endpoint)).toBe(1);
  });

  it('tells the person who is given a task whose question somebody opened', async () => {
    const ben = await member();
    const title = 'Opened, then given away';
    const { id: taskId } = await storedTask(title);
    await changedAtOnce(taskId.value, (task) =>
      askedOnceMore(task)
        .assign(team.owner, TeamMembers.of([team.owner]))
        .read(NotePosition.of(0), new Date(), team.owner),
    );

    await givenTo(ben.person, taskId.value);

    expect(await timesPushed(title, ben.endpoint)).toBe(1);
  });

  it('tells of a failure that comes again below a question that somebody opened', async () => {
    const ben = await member();
    const title = 'Fails again';
    const { id: taskId } = await storedTask(title);
    await changedAtOnce(taskId.value, (task) =>
      askedOnceMore(
        hookFailed(task).answerAs(
          {
            person: team.owner,
            team: TeamStanding.of({
              seesTeam: true,
              actsOnTeam: true,
              memberOfTeam: true,
            }),
            actors: TeamActors.of([team.owner]),
          },
          NotePosition.of(0),
          {
            ...questionOf('Try again.', new Date()),
            voice: Voice.person(team.owner),
          },
        ),
      ).unassign(),
    );
    await timesPushed(title, ben.endpoint);
    await onConversation(ben.person, taskId.value, 'read');
    // Opening it counts nothing, so something else has to.
    await asked('Asked in between');
    await recounted();
    const before = textsOf(title, ben.endpoint).length;

    await changedAtOnce(taskId.value, hookFailed);
    await recounted();

    const entry = await entryOf(
      ben.person,
      (each) => each.taskId === taskId.value,
    );
    expect(before).toBe(1);
    expect(textsOf(title, ben.endpoint)).toHaveLength(2);
    expect(entry).toMatchObject({
      unread: true,
      failure: { source: 'hook:notify', code: 'loop', occurrences: 2 },
    });
  });

  it('tells everybody of something new that fails below a question, whoever opened it, whether or not it was counted in between', async () => {
    const [ben, cy] = [await member(), await member()];
    const title = 'Fails below';
    const taskId = await asked(title);
    const told = () =>
      [ben, cy].map(({ endpoint }) => textsOf(title, endpoint).slice(1));
    const entry = () => entryOf(ben.person, (each) => each.taskId === taskId);
    await recounted();
    // Opening it counts nothing.
    await onConversation(ben.person, taskId, 'read');

    await changedAtOnce(taskId, hookFailed);
    await recounted();

    const first = 'The hook notify ran in a loop.';
    expect(told()).toEqual([[first], [first]]);
    expect(await entry()).toMatchObject({
      unread: true,
      failure: { source: 'hook:notify', occurrences: 1 },
    });

    await onConversation(ben.person, taskId, 'read');
    await asked('Asked between two failures');
    await recounted();
    await changedAtOnce(taskId, failedIn('audit'));
    await recounted();

    const both = [first, 'The hook audit ran in a loop.'];
    expect(told()).toEqual([both, both]);

    // From here on the two fail in turn.
    await onConversation(ben.person, taskId, 'read');

    for (const hook of ['notify', 'audit', 'notify']) {
      await changedAtOnce(taskId, failedIn(hook));
      await recounted();
    }

    expect(told()).toEqual([both, both]);
    expect(await entry()).toMatchObject({
      unread: false,
      failure: { source: 'hook:notify', occurrences: 1 },
    });
  });

  it('tells nobody of what a hook reports while the task is on hold, also once something else is counted', async () => {
    const ben = await member();
    const title = 'Fails on hold';
    const taskId = await askedOnHold(ben.person, title);
    await recounted();

    await changedAtOnce(taskId, hookFailed);
    await asked('Asked while another is on hold');
    await recounted();

    expect(textsOf(title, ben.endpoint)).toEqual([
      'Which region does the alert come from?',
    ]);
    expect(
      await entryOf(ben.person, (each) => each.taskId === taskId),
    ).toMatchObject({ failure: { source: 'hook:notify', occurrences: 1 } });
  });

  it('does not tell whoever opens the conversation of a task on hold again of what a hook reports after that', async () => {
    const [ben, cy] = [await member(), await member()];
    const title = 'Opened again on hold';
    const taskId = await askedOnHold(ben.person, title);
    const entry = () => entryOf(ben.person, (each) => each.taskId === taskId);
    await recounted();
    // Who opens the question first has seen it, whatever fails.
    await changedAtOnce(taskId, (task) =>
      task.read(NotePosition.of(1), new Date(), cy.person),
    );
    const { conversationId } = await entry();
    await onConversation(ben.person, taskId, 'resolve');
    // Resolving it counts nothing.
    await asked('Asked while it is resolved');
    await recounted();

    await putTo(ben.person, conversationId ?? '', 'reopen');
    await changedAtOnce(taskId, hookFailed);
    await asked('Asked after it was opened again');
    await recounted();

    const question = 'Which region does the alert come from?';
    expect(textsOf(title, ben.endpoint)).toEqual([question]);
    expect(textsOf(title, cy.endpoint)).toEqual([]);
    expect(await entry()).toMatchObject({
      failure: { source: 'hook:notify', occurrences: 1 },
    });
  });

  it('tells the others, and not the person who opens the conversation again', async () => {
    const [ben, cy, dan] = [await member(), await member(), await member()];
    const title = 'Opened again';
    const taskId = await asked(title);
    await timesPushed(title, ben.endpoint);
    await timesPushed(title, cy.endpoint);
    await onConversation(dan.person, taskId, 'read');
    const { conversationId } = await entryOf(
      ben.person,
      (each) => each.taskId === taskId,
    );
    await onConversation(ben.person, taskId, 'resolve');
    await givenTo(null, taskId);
    await recounted();
    const before = [ben, cy].map(
      ({ endpoint }) => textsOf(title, endpoint).length,
    );

    await putTo(ben.person, conversationId ?? '', 'reopen');
    await recounted();

    expect(before).toEqual([1, 1]);
    expect(textsOf(title, cy.endpoint)).toHaveLength(2);
    expect(textsOf(title, ben.endpoint)).toHaveLength(1);
  });

  it('tells also the person who opened the conversation again, once it fails as before', async () => {
    const ben = await member();
    const title = 'Opened again, fails again';
    const { id: taskId } = await storedTask(title);
    await changedAtOnce(taskId.value, (task) => hookFailed(task).unassign());
    await timesPushed(title, ben.endpoint);
    const { conversationId } = await entryOf(
      ben.person,
      (each) => each.taskId === taskId.value,
    );
    await onConversation(ben.person, taskId.value, 'read');
    await onConversation(ben.person, taskId.value, 'resolve');
    await putTo(ben.person, conversationId ?? '', 'reopen');
    await recounted();
    const before = textsOf(title, ben.endpoint).length;

    await changedAtOnce(taskId.value, hookFailed);
    await recounted();

    expect(before).toBe(1);
    expect(textsOf(title, ben.endpoint)).toHaveLength(2);
  });

  it('tells the team what somebody was asked just before they were suspended, or is asked since, and lists the rest in silence', async () => {
    const [ben, cy] = [await member(), await member()];
    const old = 'Asked long before';
    const fresh = 'Asked just before';
    const since = 'Asked since';
    const taskIds = [
      await askedOf(cy.person, old, 20 * 60_000),
      await askedOf(cy.person, fresh, 0),
      await askedOf(cy.person, since, null),
    ];
    await recounted();
    // Somebody new also hears of what others were asked a moment ago.
    const told = () =>
      [old, fresh, since].flatMap((each) =>
        textsOf(each, ben.endpoint).map(() => each),
      );
    const before = told();

    await suspended(cy.person);
    await changedAtOnce(taskIds[2], askedOnceMore);
    await recounted();

    expect(before).toEqual([]);
    expect(told()).toEqual([fresh, since]);
    expect(sent).not.toContain(pushOf(cy.endpoint, since));
    expect(
      (await inboxOf(ben.person)).flatMap(({ taskId }) => taskId ?? []),
    ).toEqual(expect.arrayContaining(taskIds));

    await changedAtOnce(taskIds[0], (task) =>
      askedOnceMore(answeredByTheLine(task)),
    );
    await recounted();

    expect(textsOf(old, ben.endpoint)).toEqual(['And which account?']);

    // Whoever answers first gets the task, as if nobody had it.
    await onConversation(ben.person, taskIds[0], 'answer');
    const answered = await app
      .get(DrizzleTaskRepository)
      .find(TaskId.of(taskIds[0]));

    expect(answered?.awaitingReview).toBe(false);
    expect(answered?.assignee).toEqual(ben.person);
  });

  it('tells the team of a new failure below an old question of somebody who cannot act', async () => {
    const [ben, cy] = [await member(), await member()];
    const title = 'Asked long ago, fails now';
    const taskId = await askedOf(cy.person, title, 20 * 60_000);
    await suspended(cy.person);
    await asked('Asked after the suspension');
    await recounted();
    const before = textsOf(title, ben.endpoint);

    await changedAtOnce(taskId, hookFailed);
    await recounted();

    expect(before).toEqual([]);
    expect(textsOf(title, ben.endpoint)).toEqual([
      'The hook notify ran in a loop.',
    ]);
    expect(sent).not.toContain(pushOf(cy.endpoint, title));
  });

  it('tells nobody of old questions when somebody is back after a week', async () => {
    const [ben, cy] = [await member(), await member()];
    const title = 'Asked a week ago';
    const taskId = await askedOf(cy.person, title, 7 * 24 * 60 * 60_000);
    await suspended(cy.person);
    await noticed('The first station drifted', ben.person);
    await recounted();
    const before = sent.length;

    await served(app)
      .delete(suspensionOf(cy.person))
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);
    await noticed('The second station drifted', ben.person);
    await recounted();

    expect(sent.slice(before)).not.toContain(pushOf(cy.endpoint, title));
    expect(sent.slice(before)).not.toContain(pushOf(ben.endpoint, title));
    expect(
      (await inboxOf(cy.person)).some((each) => each.taskId === taskId),
    ).toBe(true);
    expect(
      (await inboxOf(ben.person)).some((each) => each.taskId === taskId),
    ).toBe(false);
  });

  it('knows when each person joined each team', async () => {
    const [one, other] = [await member(), await member()];
    const joined = new Date('2026-12-01T09:00:00.000Z');
    await db
      .update(schema.teamMember)
      .set({ createdAt: joined })
      .where(eq(schema.teamMember.userId, one.person.value));
    const dates = app.get<TeamJoinDatesPort>(TEAM_JOIN_DATES, {
      strict: false,
    });
    const teamId = team.teamId.value;

    expect(await dates.of(one.person)).toEqual(new Map([[teamId, joined]]));

    const all = await dates.ofAll(team.workspaceId);

    expect(all.get(one.person.value)).toEqual(new Map([[teamId, joined]]));
    expect(all.get(other.person.value)?.get(teamId)).not.toEqual(joined);
  });

  it('takes the open and the resolved tasks of an admin out of their inbox while they lost the role, and leaves them the task page', async () => {
    const { person } = await member();
    await db
      .delete(schema.teamMember)
      .where(eq(schema.teamMember.userId, person.value));
    const hasRole = (role: 'admin' | 'member') =>
      served(app)
        .patch(`/api/workspaces/${team.slug}/members/${person.value}`)
        .set(TEST_USER_HEADER, team.owner.value)
        .send({ role })
        .expect(204);
    const reads = (path: string) =>
      served(app).get(path).set(TEST_USER_HEADER, person.value);
    const inbox = `/api/workspaces/${team.slug}/inbox`;

    await hasRole('admin');
    const open = await askedOf(person, 'Asked of an admin', 0);
    const resolved = await askedOf(person, 'Resolved by an admin', 0);
    const opened = await entryOf(person, (each) => each.taskId === open);
    const link = `${inbox}/${opened.conversationId}`;
    await onConversation(person, resolved, 'read');
    await onConversation(person, resolved, 'resolve');
    const tasksOf = (entries: readonly Entry[]) =>
      entries.flatMap(({ taskId }) => taskId ?? []);
    const listed = async () => ({
      open: tasksOf(await inboxOf(person)),
      resolved: tasksOf(
        bodyOf<{ readonly items: Entry[] }>(
          await reads(`${inbox}?state=resolved`).expect(200),
        ).items,
      ),
    });
    const before = await listed();

    await hasRole('member');

    expect(before).toEqual({ open: [open], resolved: [resolved] });
    expect(await listed()).toEqual({ open: [], resolved: [] });
    // The link still shows it, without asking them.
    const shown = bodyOf<Record<string, unknown>>(
      await reads(link).expect(200),
    );
    await putTo(person, opened.conversationId ?? '', 'read');

    expect(shown).toMatchObject({
      standing: null,
      answerable: false,
      resolvable: false,
      unread: false,
      notes: [{ body: 'Which region does the alert come from?' }],
    });

    for (const taskId of [open, resolved]) {
      const page = `/api/teams/${team.teamId.value}/tasks/${taskId}`;
      const notes = bodyOf<readonly { readonly body: string }[]>(
        await reads(`${page}/notes?from=0&to=0`).expect(200),
      );

      await reads(page).expect(200);
      expect(notes.map(({ body }) => body)).toEqual([
        'Which region does the alert come from?',
      ]);
    }

    await hasRole('admin');

    expect(await listed()).toEqual(before);
    expect(bodyOf(await reads(link).expect(200))).toMatchObject({
      standing: 'assignee',
      answerable: true,
      unread: true,
    });
  });

  it('says what is asked then, not what is answered already', async () => {
    const ben = await member();
    const title = 'Asked twice';
    const task = asked(title);
    meanwhile.set(pushOf(ben.endpoint, title), async () => {
      const taskId = await task;
      await onConversation(ben.person, taskId, 'answer');

      await changedAtOnce(taskId, askedOnceMore);
    });

    await task;
    await eventually(
      async () => textsOf(title, ben.endpoint).length > 1,
      60_000,
    );
    await timesPushed(title, ben.endpoint);

    const [first, ...later] = textsOf(title, ben.endpoint);

    expect(first).toBe('Which region does the alert come from?');
    expect(new Set(later)).toEqual(new Set(['And which account?']));
  });

  it.each(['memories', 'task-proposals', 'alert'] as const)(
    'tells of what is asked about a task: %s',
    async (form) => {
      const ben = await member();
      const title = `Asked with ${form}`;
      const { id: taskId } = await storedTask(title);

      await app
        .get<InboxRequestsPort>(INBOX_REQUESTS)
        .create({ taskId, form, about: randomUUID() });

      expect(await timesPushed(title, ben.endpoint)).toBe(1);
    },
  );

  it.each([
    [
      'was given the task',
      async ({ person }: Seat, taskId: string) => givenTo(person, taskId),
    ],
    [
      'has the task no more, which is the whole team’s again',
      async ({ person }: Seat, taskId: string) => {
        await givenTo(person, taskId);
        await givenTo(null, taskId);
      },
    ],
  ])('goes out again to a person who %s', async (title, change) => {
    const ben = await member();
    const task = asked(title);
    meanwhile.set(pushOf(ben.endpoint, title), async () => {
      await change(ben, await task);
    });

    await task;

    expect(await timesPushed(title, ben.endpoint)).toBe(2);
  });

  it('goes to a person who only followed the task, once they are given it', async () => {
    const ben = await member();
    const title = 'Followed first';
    meanwhile.set(pushOf(ben.endpoint, title), async () => {});
    const taskId = await asked(title);
    await timesPushed(title, ben.endpoint);
    await askedOfAColleague(ben, taskId);
    await timesPushed(title, ben.endpoint);
    const whileFollowing = textsOf(title, ben.endpoint);

    await givenTo(ben.person, taskId);
    await eventually(
      async () => textsOf(title, ben.endpoint).length > whileFollowing.length,
      60_000,
    );

    expect(whileFollowing).not.toContain('And which account?');
    expect(textsOf(title, ben.endpoint).slice(whileFollowing.length)).toEqual([
      'And which account?',
    ]);
  });

  it('leaves out the browser that has it already', async () => {
    const ben = await member();
    const phone = `${ben.endpoint}-phone`;
    const title = 'Which browser?';
    await turnsOn(ben.person, phone);
    meanwhile.set(pushOf(ben.endpoint, title), async () => {});

    await asked(title);

    expect(await timesPushed(title, ben.endpoint)).toBe(2);
    expect(await timesPushed(title, phone)).toBe(1);
  });

  const questions: readonly (readonly [
    string,
    (ben: Seat, taskId: string) => Promise<void>,
  ])[] = [
    [
      'left the team',
      async ({ person }) => {
        await db
          .delete(schema.teamMember)
          .where(
            and(
              eq(schema.teamMember.teamId, team.teamId.value),
              eq(schema.teamMember.userId, person.value),
            ),
          );
      },
    ],
    [
      'was suspended from the workspace',
      async ({ person }) => {
        await served(app)
          .put(
            `/api/workspaces/${team.slug}/members/${person.value}/suspension`,
          )
          .set(TEST_USER_HEADER, team.owner.value)
          .expect((answer) => expect(answer.status).toBeLessThan(300));
      },
    ],
    [
      'is in the workspace no more',
      async ({ person }) => {
        await db
          .delete(schema.teamMember)
          .where(eq(schema.teamMember.userId, person.value));
        await db
          .delete(schema.workspaceMember)
          .where(eq(schema.workspaceMember.userId, person.value));
      },
    ],
    [
      'gave the browser to somebody else',
      async ({ endpoint }) => {
        const other = UserId.of(randomUUID());

        await db.insert(schema.user).values({
          id: other.value,
          name: 'Cy',
          email: `${other.value}@example.com`,
        });
        await turnsOn(other, endpoint);
      },
    ],
    [
      'opened the question first',
      ({ person }, taskId) => onConversation(person, taskId, 'read'),
    ],
    [
      'answered the question without opening it',
      ({ person }, taskId) => onConversation(person, taskId, 'answer'),
    ],
    [
      'lost the question to a colleague who answered it',
      (_, taskId) => onConversation(team.owner, taskId, 'answer'),
    ],
    [
      'lost the task to a colleague',
      (_, taskId) => givenTo(team.owner, taskId),
    ],
    [
      'only follows the task, which a colleague is asked about now',
      askedOfAColleague,
    ],
    [
      'resolved the question',
      ({ person }, taskId) => onConversation(person, taskId, 'resolve'),
    ],
    [
      'has a question on a task that was deleted',
      async (_, taskId) => {
        await served(app)
          .delete(`/api/teams/${team.teamId.value}/tasks/${taskId}`)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect((answer) => expect(answer.status).toBeLessThan(300));
      },
    ],
  ];

  it.each(questions)(
    'stays away from a person who %s',
    async (title, change) => {
      const ben = await member();
      const changed: string[] = [];
      const task = asked(title);
      meanwhile.set(pushOf(ben.endpoint, title), async () => {
        await change(ben, await task);
        changed.push(title);
      });

      await task;

      expect(await timesPushed(title, ben.endpoint)).toBe(1);
      expect(changed).toEqual([title]);
    },
  );

  it('stays away from a person whose notice is settled', async () => {
    const ben = await member();
    const title = 'The station drifted';
    let settled = false;
    meanwhile.set(pushOf(ben.endpoint, title), async () => {
      const { id } = await entryOf(
        ben.person,
        (each) => each.kind === 'notice' && each.headline === title,
      );

      await served(app)
        .post(`/api/workspaces/${team.slug}/inbox/notices/${id}/resolve`)
        .set(TEST_USER_HEADER, ben.person.value)
        .expect(204);
      settled = true;
    });

    await noticed(title, ben.person);

    expect(await timesPushed(title, ben.endpoint)).toBe(1);
    expect(settled).toBe(true);
  });
});
