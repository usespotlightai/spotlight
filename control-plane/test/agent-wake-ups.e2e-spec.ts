import { randomUUID } from 'node:crypto';

import {
  AGENT_SPENDING,
  type AgentSpendingPort,
} from '@agents/application/ports/agent-spending.port';
import {
  HAPPENINGS,
  type HappeningsPort,
} from '@agents/application/ports/happenings.port';
import {
  ROUTINES,
  type RoutinesPort,
} from '@agents/application/ports/routines.port';
import {
  WAKE_UPS,
  type WakeUpRequest,
  type WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import {
  AGENT_SPEND_REPOSITORY,
  type AgentSpendRepository,
} from '@agents/domain/repositories/agent-spend.repository';
import {
  AGENT_REPOSITORY,
  type AgentRepository,
} from '@agents/domain/repositories/agent.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { INestApplication } from '@nestjs/common';
import { EventSubscribers } from '@platform/events/event-subscribers';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { DomainEventSubscriber } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const YEAR_MS = 365 * 24 * 60 * 60_000;

// Work starts a run for each wake-up that is let go, and these tests take its part.
class WithoutWork extends EventSubscribers {
  override register(subscribers: readonly DomainEventSubscriber[]): void {
    super.register(
      subscribers.filter((each) => !each.name.startsWith('work.')),
    );
  }
}

// No turn of its own comes due while the tests run.
const YEARLY = '0 4 1 1 *';

describe('what an agent starts by itself (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let agentId: AgentId;
  let wakeUps: WakeUpsPort;
  let routines: RoutinesPort;
  let happenings: HappeningsPort;
  let spending: AgentSpendingPort;

  const http = (
    user: string,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) =>
    served(app)[method](`/api/${path}`).set(TEST_USER_HEADER, user).send(body);

  const chatOf = (person: string) =>
    ({ kind: 'private', chatId: randomUUID(), personId: person }) as const;

  const wakeFor = (
    key: string,
    place: WakeUpRequest['place'],
    kind: WakeUpRequest['cause']['kind'] = 'task-ended',
  ) =>
    wakeUps.request({
      agentId,
      place,
      cause: { kind, key, subject: key, instruction: null },
    });

  const inState = (state: (typeof schema.wakeUp.$inferSelect)['state']) =>
    db
      .select()
      .from(schema.wakeUp)
      .where(
        and(
          eq(schema.wakeUp.agentId, agentId.value),
          eq(schema.wakeUp.state, state),
        ),
      );

  const oneIn = (state: (typeof schema.wakeUp.$inferSelect)['state']) =>
    eventually(async () => (await inState(state))[0]);

  // How many transactions wait for one that changes an agent.
  const waiting = async (): Promise<number> => {
    const { rows } = await db.execute(
      sql`select distinct waits.pid from pg_locks waits join pg_locks uses on uses.pid = waits.pid where not waits.granted and uses.relation = 'agent'::regclass and uses.database = (select oid from pg_database where datname = current_database())`,
    );

    return rows.length;
  };

  // Runs the others while the first is done but not yet stored, until so many of them wait for it.
  const whileHeld = async <T>(
    first: () => Promise<unknown>,
    many: number,
    others: () => Promise<T>,
  ): Promise<T> => {
    let hold = () => {};
    const held = new Promise<void>((resolve) => {
      hold = resolve;
    });
    // Begun out here, so that they are not part of the transaction.
    const running = held.then(others);

    await app.get(DrizzleContext).inTransaction(async () => {
      await first();
      hold();
      await eventually(async () => (await waiting()) >= many);
    });

    return running;
  };

  const spentSoFar = async (dollars: number): Promise<void> => {
    const month = new Date().toISOString().slice(0, 7);

    await db.insert(schema.agentSpend).values({
      agentId: agentId.value,
      month,
      workspaceId: team,
      teamId: team,
      stopped: false,
      announced: [],
    });
    await db.insert(schema.agentCharge).values({
      agentId: agentId.value,
      key: randomUUID(),
      month,
      dollars,
      state: 'settled',
      estimated: false,
      chargedAt: new Date(),
    });
  };

  beforeAll(async () => {
    app = await openApp((module) =>
      module.overrideProvider(EventSubscribers).useValue(new WithoutWork()),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
    wakeUps = app.get<WakeUpsPort>(WAKE_UPS);
    routines = app.get<RoutinesPort>(ROUTINES);
    happenings = app.get<HappeningsPort>(HAPPENINGS);
    spending = app.get<AgentSpendingPort>(AGENT_SPENDING);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    team = `awake-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, team);

    const added = bodyOf<{ id: string }>(
      await http(seat.member, 'post', `teams/${team}/agents`, {
        name: 'Juno',
      }).expect(201),
    );

    agentId = AgentId.of(added.id);
  });

  afterEach(async () => {
    for (const table of [
      schema.wakeUp,
      schema.routine,
      schema.agentSpend,
      schema.notebook,
    ]) {
      await db.delete(table).where(eq(table.workspaceId, team));
    }

    await db.delete(schema.agent).where(eq(schema.agent.workspaceId, team));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, team));
    await seat.unseat();
  });

  it('works on one at a time in each chat, and gathers what comes meanwhile in the next', async () => {
    const chat = chatOf(seat.member);

    expect(await wakeFor('first', chat)).toBe('waiting');
    const first = await oneIn('admitted');

    await Promise.all(['a', 'b', 'c', 'c'].map((key) => wakeFor(key, chat)));
    expect(await inState('waiting')).toHaveLength(1);

    const run = RunId.of(randomUUID());
    await wakeUps.start(first.id, run);
    await wakeUps.ended(run, 'spoke');

    const second = await eventually(async () =>
      (await inState('admitted')).find((each) => each.id !== first.id),
    );
    const next = RunId.of(randomUUID());

    await wakeUps.start(second.id, next);

    const started = await wakeUps.ofRun(next);

    expect(started?.trust).toBe('internal');
    expect(started?.causes.map((each) => each.subject).sort()).toEqual([
      'a',
      'b',
      'c',
    ]);
    // The occurrence that woke it before does not wake it again.
    expect(await wakeFor('first', chat)).toBe('waiting');
    expect(await inState('waiting')).toHaveLength(0);
  });

  it('keeps each thread apart from the team chat, and shows the whole team which one it is', async () => {
    const thread = { kind: 'thread', chatId: randomUUID() } as const;

    await wakeFor('first', { kind: 'main' });
    await oneIn('admitted');
    await wakeFor('for the team', { kind: 'main' });
    await wakeFor('for the thread', thread);
    await wakeFor('for the thread too', thread);

    expect(
      (await inState('waiting')).map((each) => each.placeKey).sort(),
    ).toEqual(['main', `thread:${thread.chatId}`]);

    for (const person of [seat.member, seat.owner]) {
      const seen = bodyOf<{ place: object; causes: object[] }[]>(
        await http(person, 'get', `agents/${agentId.value}/wake-ups`).expect(
          200,
        ),
      );

      expect(seen.find((each) => each.causes.length === 2)?.place).toEqual(
        thread,
      );
    }
  });

  it('keeps a look back at completed tasks apart from other work in the same chat', async () => {
    const chat = chatOf(seat.member);

    await wakeFor('first', chat);
    await oneIn('admitted');
    await wakeFor('plan', chat, 'routine');
    await wakeFor('look', chat, 'team-task-ended');
    await wakeFor('another look', chat, 'team-task-ended');

    expect(await inState('waiting')).toHaveLength(2);
  });

  it('lets a look back of a paused agent wait, so that its refusal is heard with the reason', async () => {
    const chat = chatOf(seat.member);

    await http(seat.member, 'put', `agents/${agentId.value}/pause`).expect(204);
    expect(await wakeFor('other work', chat)).toEqual({ refused: 'paused' });
    expect(await wakeFor('look', chat, 'team-task-ended')).toBe('waiting');
    await oneIn('refused');
  });

  it('takes a newer run for a wake-up, and does not end with the run it replaced', async () => {
    await wakeFor('one', chatOf(seat.member));
    const wakeUp = await oneIn('admitted');
    const overtaken = RunId.of(randomUUID());
    const run = RunId.of(randomUUID());

    await wakeUps.start(wakeUp.id, overtaken);
    await wakeUps.start(wakeUp.id, run);
    await wakeUps.ended(overtaken, 'failed');
    expect(await inState('started')).toHaveLength(1);

    await wakeUps.ended(run, 'quiet');
    expect((await inState('ended'))[0]?.outcome).toBe('quiet');
  });

  it('shows what was planned in a private chat only to its person', async () => {
    const chat = chatOf(seat.member);

    await wakeFor('mine', chat, 'follow-up');
    await wakeFor('theirs', chatOf(seat.owner), 'follow-up');
    await routines.plan({
      agentId,
      place: chat,
      title: 'Check the deploy',
      instruction: 'Look again.',
      schedule: { at: new Date(Date.now() + YEAR_MS) },
      timezone: 'Europe/Luxembourg',
      by: { kind: 'person', userId: UserId.of(seat.member) },
    });

    const seenBy = async (user: string) => ({
      wakeUps: bodyOf<{ causes: { subject: string }[] }[]>(
        await http(user, 'get', `agents/${agentId.value}/wake-ups`).expect(200),
      ).flatMap((each) => each.causes.map((cause) => cause.subject)),
      routines: bodyOf<object[]>(
        await http(user, 'get', `agents/${agentId.value}/routines`).expect(200),
      ).length,
    });

    expect(await seenBy(seat.member)).toEqual({
      wakeUps: ['mine'],
      routines: 1,
    });
    expect(await seenBy(seat.owner)).toEqual({
      wakeUps: ['theirs'],
      routines: 0,
    });
    expect(await routines.ofAgent(agentId, null)).toEqual([]);
  });

  it('ends what a private chat planned when that chat is gone, and lets nobody else touch it', async () => {
    const chat = chatOf(seat.member);
    const planned = await routines.plan({
      agentId,
      place: chat,
      title: 'Check the deploy',
      instruction: 'Look again.',
      schedule: { cron: YEARLY },
      timezone: null,
      by: { kind: 'person', userId: UserId.of(seat.member) },
    });
    const run = { kind: 'agent', runId: RunId.of(randomUUID()) } as const;

    expect(
      await routines.cancel({
        agentId,
        routineId: planned.id,
        viewer: null,
        by: run,
      }),
    ).toBe(false);
    await http(
      seat.owner,
      'patch',
      `agents/${agentId.value}/routines/${planned.id}`,
      { title: 'Mine' },
    ).expect(404);

    await db
      .update(schema.routine)
      .set({ nextDueAt: new Date() })
      .where(eq(schema.routine.id, planned.id));
    await wakeUps.cancel((await oneIn('admitted')).id);

    await eventually(
      async () =>
        (
          await db
            .select()
            .from(schema.routine)
            .where(eq(schema.routine.id, planned.id))
        ).length === 0,
    );
  });

  it.each(['thread', 'question'])(
    'stores no routine with a %s as its place',
    async (kind) => {
      const planned = await routines.plan({
        agentId,
        place: { kind: 'main' },
        title: 'Check the deploy',
        instruction: 'Look again.',
        schedule: { cron: YEARLY },
        timezone: null,
        by: { kind: 'person', userId: UserId.of(seat.member) },
      });

      await expect(
        db
          .update(schema.routine)
          .set({ placeKind: sql`${kind}`, placeReference: 'chat_1' })
          .where(eq(schema.routine.id, planned.id)),
      ).rejects.toMatchObject({
        cause: { constraint: 'routine_known_values' },
      });
    },
  );

  it('plans at most 50 routines, also when several are planned at once', async () => {
    const plan = () =>
      routines.plan({
        agentId,
        place: { kind: 'main' },
        title: 'Look back',
        instruction: 'Look back.',
        schedule: { cron: YEARLY },
        timezone: null,
        by: { kind: 'person', userId: UserId.of(seat.member) },
      });

    for (let made = 0; made < 48; made += 1) {
      await plan();
    }

    const last = await Promise.allSettled([plan(), plan(), plan(), plan()]);

    expect(last.filter((each) => each.status === 'fulfilled')).toHaveLength(2);
    expect(await routines.ofAgent(agentId, null)).toHaveLength(50);

    const applied = async (many: number) => {
      const read = await http(
        seat.owner,
        'get',
        `v1/resources/workspaces/${team}/agents/import?address=team/juno`,
      ).expect(200);

      return http(seat.owner, 'put', `v1/resources/agents/${agentId.value}`, {
        key: 'juno',
        name: 'Juno',
        harness: 'claude-code',
        routines: Array.from({ length: many }, (_, at) => ({
          key: `yearly-${at}`,
          cron: YEARLY,
          instruction: 'Look back.',
        })),
      }).set('If-Match', read.headers.etag);
    };

    const refused = await applied(1);

    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain(
      'An agent can have 50 routines and follow-ups, and this one already has 50 from the app.',
    );
    expect(
      bodyOf<object>(
        await http(seat.owner, 'get', `agents/${agentId.value}`).expect(200),
      ),
    ).toMatchObject({ managedBy: 'app' });

    const cancelThree = async () => {
      for (const { id } of (await routines.ofAgent(agentId, null)).slice(
        0,
        3,
      )) {
        await routines.cancel({
          agentId,
          routineId: id,
          viewer: null,
          by: { kind: 'person', userId: UserId.of(seat.member) },
        });
      }
    };

    await cancelThree();

    // Three people take the last places, and the apply comes before that is stored.
    const late = await whileHeld(
      async () => {
        await plan();
        await plan();
        await plan();
      },
      1,
      () => applied(2),
    );

    expect(late.status).toBe(422);
    expect(await routines.ofAgent(agentId, null)).toHaveLength(50);

    await cancelThree();

    // An apply with two and three people wait together for the three places.
    const [apply, ...plans] = await whileHeld(
      () => app.get<AgentRepository>(AGENT_REPOSITORY).locked(agentId),
      4,
      () => Promise.allSettled([applied(2), plan(), plan(), plan()]),
    );
    const added = plans.filter((each) => each.status === 'fulfilled').length;
    const isApplied =
      apply.status === 'fulfilled' && apply.value.status === 200;

    expect(added).toBe(isApplied ? 1 : 3);
    await eventually(
      async () =>
        (await routines.ofAgent(agentId, null)).length ===
        47 + added + (isApplied ? 2 : 0),
    );
  });

  it('wakes for a follow-up once, and late when the agent was paused', async () => {
    const chat = chatOf(seat.member);
    const planned = await routines.plan({
      agentId,
      place: chat,
      title: 'Check the deploy',
      instruction: 'Look again.',
      schedule: { at: new Date(Date.now() + YEAR_MS) },
      timezone: null,
      by: { kind: 'person', userId: UserId.of(seat.member) },
    });
    const longAgo = new Date(Date.now() - 60 * 60_000);

    await http(seat.member, 'put', `agents/${agentId.value}/pause`).expect(204);
    await db
      .update(schema.routine)
      .set({
        nextDueAt: longAgo,
        schedule: { kind: 'once', at: longAgo.toISOString(), timezone: 'UTC' },
      })
      .where(eq(schema.routine.id, planned.id));

    const held = await eventually(async () => {
      const [row] = await db
        .select()
        .from(schema.routine)
        .where(eq(schema.routine.id, planned.id));

      return row.nextDueAt && row.nextDueAt > longAgo && row;
    });

    expect(held.state).toBe('active');
    expect(await wakeFor('meanwhile', chat)).toEqual({ refused: 'paused' });

    await http(seat.member, 'delete', `agents/${agentId.value}/pause`).expect(
      204,
    );
    await db
      .update(schema.routine)
      .set({ nextDueAt: new Date() })
      .where(eq(schema.routine.id, planned.id));

    const wakeUp = await oneIn('admitted');
    const run = RunId.of(randomUUID());

    await wakeUps.start(wakeUp.id, run);
    expect((await wakeUps.ofRun(run))?.causes).toEqual([
      {
        key: `routine:${planned.id}:1`,
        kind: 'follow-up',
        subject: 'Check the deploy',
        instruction: 'Look again.',
        late: true,
        happened: null,
      },
    ]);
    expect(await routines.ofAgent(agentId, UserId.of(seat.member))).toEqual([]);
  });

  it('wakes for an event that matches, twice at most for a burst, and marks it as from outside', async () => {
    const read = await http(
      seat.owner,
      'get',
      `v1/resources/workspaces/${team}/agents/import?address=team/juno`,
    ).expect(200);

    await http(seat.owner, 'put', `v1/resources/agents/${agentId.value}`, {
      key: 'juno',
      name: 'Juno',
      harness: 'claude-code',
      routines: [
        {
          key: 'red-main',
          on: 'github.checks.failed',
          match: { branch: 'main' },
          instruction: 'Find the change that broke it.',
        },
        { key: 'yearly', cron: YEARLY, instruction: 'Look back.' },
      ],
    })
      .set('If-Match', read.headers.etag)
      .expect(200);

    const declared = await eventually(async () => {
      const listed = await routines.ofAgent(agentId, null);

      return listed.length === 2 && listed;
    });

    expect(declared.map((each) => each.title).sort()).toEqual([
      'Red main',
      'Yearly',
    ]);
    expect(declared.every((each) => each.definedIn === 'terraform')).toBe(true);
    await http(
      seat.member,
      'delete',
      `agents/${agentId.value}/routines/${declared[0]?.id}`,
    ).expect(403);

    const arrived = (key: string, branch: string, causedByTask = false) =>
      happenings.arrived({
        workspaceId: WorkspaceId.of(team),
        teamIds: [TeamId.of(team)],
        event: 'github.checks.failed',
        facts: { branch, check: 'build' },
        key,
        causedByTask,
        openTasks: async () => [],
      });
    const all = () =>
      db
        .select()
        .from(schema.wakeUp)
        .where(eq(schema.wakeUp.agentId, agentId.value));

    await arrived('other', 'topic');
    await arrived('own', 'main', true);
    expect(await all()).toEqual([]);

    await Promise.all(
      Array.from({ length: 50 }, (_, at) => arrived(String(at), 'main')),
    );

    const woken = await all();

    expect(woken.length).toBeLessThanOrEqual(2);
    expect(woken.every((each) => each.placeKind === 'outside')).toBe(true);
    expect(
      await db
        .select()
        .from(schema.wakeUpCause)
        .where(eq(schema.wakeUpCause.agentId, agentId.value)),
    ).toHaveLength(50);
  });

  it('stops at the ceiling, and goes on when an admin raises it', async () => {
    const chat = chatOf(seat.member);

    await spentSoFar(49.8);
    expect(await wakeFor('too much', chat)).toBe('waiting');
    await oneIn('refused');

    const settings = async () =>
      bodyOf<{ standing: string }>(
        await http(seat.member, 'get', `agents/${agentId.value}`).expect(200),
      );

    expect((await settings()).standing).toBe('at-ceiling');
    expect(await wakeFor('still', chat)).toEqual({ refused: 'at-ceiling' });
    expect(await wakeFor('look', chat, 'team-task-ended')).toBe('waiting');
    expect(
      bodyOf<object>(
        await http(
          seat.member,
          'get',
          `agents/${agentId.value}/spending`,
        ).expect(200),
      ),
    ).toMatchObject({
      spent: 49.8,
      ceiling: 50,
      atCeiling: true,
      resting: false,
    });

    await http(seat.owner, 'patch', `agents/${agentId.value}`, {
      monthlyCeiling: 70,
    }).expect(200);
    await eventually(async () => (await settings()).standing === 'active');
    expect(await wakeFor('again', chat)).toBe('waiting');
    await oneIn('admitted');
  });

  it('lets questions go beside other work and join nothing else, and shows where they are', async () => {
    const at = (question: string) => ({ kind: 'question', question }) as const;

    await wakeFor('working', { kind: 'main' });
    await oneIn('admitted');

    await wakeFor('first', at('task_1:3'), 'task-asked');
    await wakeFor('second', at('task_1:7'), 'task-asked');
    await wakeFor('meanwhile', { kind: 'main' }, 'task-asked');
    await wakeFor('later', { kind: 'main' }, 'task-asked');
    expect(await wakeFor('first', at('task_1:3'), 'task-asked')).toBe(
      'waiting',
    );

    // Each goes at once in its own place, and the main chat has one at a time.
    await eventually(async () => (await inState('admitted')).length === 3);
    expect(
      (await inState('admitted')).map((each) => [each.placeKey, each.lane]),
    ).toEqual(
      expect.arrayContaining([
        ['main', 0],
        ['question:task_1:3', 1],
        ['question:task_1:7', 2],
      ]),
    );
    expect((await inState('waiting')).map((each) => each.placeKey)).toEqual([
      'main',
    ]);

    const shown = bodyOf<
      { place: { kind: string }; causes: { subject: string }[] }[]
    >(
      await http(seat.member, 'get', `agents/${agentId.value}/wake-ups`).expect(
        200,
      ),
    ).filter((each) => each.place.kind === 'question');

    expect(
      shown.map(({ causes }) => causes.map((each) => each.subject)),
    ).toEqual(expect.arrayContaining([['first'], ['second']]));
    expect(shown).toHaveLength(2);
  });

  it('keeps the last part of the ceiling for questions, until an admin raises it', async () => {
    const chat = chatOf(seat.member);
    const spends = app.get<AgentSpendRepository>(AGENT_SPEND_REPOSITORY);
    const now = SpendingMonth.at(new Date());
    const next = SpendingMonth.at(now.endsAt);
    const onItsPage = async () =>
      bodyOf<object>(
        await http(
          seat.member,
          'get',
          `agents/${agentId.value}/spending`,
        ).expect(200),
      );

    await spentSoFar(39.8);
    expect(await wakeFor('a routine', chat, 'routine')).toBe('waiting');
    await oneIn('refused');

    expect(await onItsPage()).toMatchObject({
      spent: 39.8,
      atCeiling: false,
      resting: true,
    });
    expect(await spends.holdsOwnWork(agentId, now)).toBe(true);
    expect(await spends.holdsOwnWork(agentId, next)).toBe(false);
    expect(
      (await spends.heldBefore(next, 1_000)).filter((each) =>
        each.agentId.equals(agentId),
      ),
    ).toMatchObject([{ resting: true, stopped: false, warned: [50] }]);
    expect(
      (await spends.restingIn(now, 1_000, null)).map((each) => each.value),
    ).toContain(agentId.value);
    expect(
      (await spends.restingIn(now, 1_000, agentId)).map((each) => each.value),
    ).not.toContain(agentId.value);
    expect(await wakeFor('another', chat, 'routine')).toEqual({
      refused: 'at-ceiling',
    });
    expect(await wakeFor('asked', chat, 'task-asked')).toBe('waiting');
    await oneIn('admitted');

    await http(seat.owner, 'patch', `agents/${agentId.value}`, {
      monthlyCeiling: 60,
    }).expect(200);
    await eventually(
      async () => !(await spends.holdsOwnWork(agentId, now)) || undefined,
    );
    expect(await onItsPage()).toMatchObject({ ceiling: 60, resting: false });
    expect(await wakeFor('again', chat, 'routine')).toBe('waiting');
  });

  it('charges a renewal once, and gives back what a cancelled wake-up reserved', async () => {
    const run = RunId.of(randomUUID());

    await Promise.all([
      spending.charge({ agentId, runId: run }),
      spending.charge({ agentId, runId: run }),
    ]);
    await wakeFor('one', chatOf(seat.member));

    const wakeUp = await oneIn('admitted');
    const charges = () =>
      db
        .select()
        .from(schema.agentCharge)
        .where(eq(schema.agentCharge.agentId, agentId.value));

    expect(await charges()).toHaveLength(2);
    await wakeUps.cancel(wakeUp.id);
    await eventually(async () => (await charges()).length === 1);
  });

  it('keeps every revision of the notebook, and refuses an edit of an older one', async () => {
    const path = `agents/${agentId.value}/notebook`;
    const revise = (base: number, body: string) =>
      http(seat.member, 'put', path, { base, body });

    expect(
      bodyOf<object>(await http(seat.member, 'get', path).expect(200)),
    ).toEqual({ revision: 0, body: '', by: null, at: null });

    await revise(0, 'One').expect(200);
    await revise(1, 'Two').expect(200);
    await revise(1, 'Three').expect(409);
    await revise(2, 'x'.repeat(8_001)).expect(422);

    const restored = await http(
      seat.member,
      'post',
      `${path}/revisions/1/restore`,
      { base: 2 },
    ).expect(200);

    expect(bodyOf<object>(restored)).toMatchObject({
      revision: 3,
      body: 'One',
      by: { kind: 'person', id: seat.member },
    });
    expect(
      bodyOf<object[]>(
        await http(seat.member, 'get', `${path}/revisions`).expect(200),
      ),
    ).toHaveLength(3);
  });

  it('plans, changes and cancels a routine in the app', async () => {
    const path = `agents/${agentId.value}/routines`;

    await http(seat.member, 'post', path, {
      title: 'Often',
      instruction: 'Look.',
      cron: 'soon',
    }).expect(422);
    await http(seat.member, 'post', path, {
      title: 'Never',
      instruction: 'Look.',
    }).expect(400);

    const planned = bodyOf<{ id: string; nextDueAt: string }>(
      await http(seat.member, 'post', path, {
        title: 'Yearly',
        instruction: 'Look back.',
        cron: YEARLY,
        timezone: 'Europe/Luxembourg',
      }).expect(201),
    );

    // Four o'clock in Luxembourg is three in UTC in winter.
    expect(new Date(planned.nextDueAt).getUTCHours()).toBe(3);

    const changed = await http(seat.owner, 'patch', `${path}/${planned.id}`, {
      title: 'Each year',
    }).expect(200);

    expect(bodyOf<object>(changed)).toMatchObject({
      title: 'Each year',
      cron: YEARLY,
      by: { kind: 'person', id: seat.member },
    });

    await http(seat.member, 'delete', `${path}/${planned.id}`).expect(204);
    await http(seat.member, 'delete', `${path}/${planned.id}`).expect(404);
  });

  it('forgets everything about an agent that is deleted', async () => {
    await wakeFor('one', chatOf(seat.member));
    await oneIn('admitted');
    await http(seat.member, 'put', `agents/${agentId.value}/notebook`, {
      base: 0,
      body: 'One',
    }).expect(200);
    await http(seat.owner, 'delete', `agents/${agentId.value}`).expect(204);

    await eventually(async () => {
      const left = await Promise.all(
        [schema.wakeUp, schema.agentSpend, schema.notebook].map((table) =>
          db.select().from(table).where(eq(table.workspaceId, team)),
        ),
      );

      return left.every((rows) => rows.length === 0);
    });
  });
});
