import { randomUUID } from 'node:crypto';
import { get, type IncomingMessage } from 'node:http';
import { setTimeout as waited } from 'node:timers/promises';

import {
  SESSION_READER,
  type SessionHeaders,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import type { INestApplication } from '@nestjs/common';
import { SHARED_FOR_MS } from '@platform/access/access-rechecks';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  EDITOR_SESSIONS,
  type EditorSessionsPort,
} from '@runners/application/ports/editor-sessions.port';
import {
  FORWARD_SESSIONS,
  type ForwardSessionsPort,
} from '@runners/application/ports/forward-sessions.port';
import {
  RUN_STREAM,
  type RunStreamPort,
} from '@runs/application/ports/run-stream.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { WebSocket } from 'ws';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf, parsedAs } from './support/body';
import { eventually } from './support/eventually';
import { addressOf, httpServerOf } from './support/http-server';
import { watchedLive } from './support/live';
import { deleteRunnersOf } from './support/runners';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const IMAGE = 'ghcr.io/acme/runner:main';
const PORT = 5173;
const RENEW_MS = 200;

interface Ticket {
  readonly sandboxId: string;
  readonly holder: string;
}

describe('a connection that is open while the access of its person changes (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Awaited<ReturnType<typeof createTeam>>;
  let host: string;
  let poolToken: string;
  let sandbox: { readonly sandboxId: string; readonly sandboxToken: string };
  let member: string;
  const opened: WebSocket[] = [];
  const ended = new Set<string>();
  let away = false;

  const base = () => `127.0.0.1:${addressOf(httpServerOf(app)).port}`;
  const as = (id: string, session = 'first') => ({
    [TEST_USER_HEADER]: id,
    cookie: `session=${id}-${session}`,
  });
  const pool = () => ({ authorization: `Bearer ${poolToken}` });
  const task = () => team.list.id.value;

  const socket = (path: string, headers: Record<string, string>) => {
    const each = new WebSocket(`ws://${base()}${path}`, { headers });
    // One that was refused is still connecting when the test ends it.
    each.on('error', () => undefined);
    opened.push(each);
    return each;
  };
  const answerOf = (each: WebSocket) =>
    new Promise<number>((done) => {
      each.once('unexpected-response', (_request, response) =>
        done(response.statusCode ?? 0),
      );
      each.once('open', () => done(101));
    });
  const closeOf = (each: WebSocket) =>
    new Promise<{ code: number; reason: string }>((done) => {
      each.once('close', (code, reason) =>
        done({ code, reason: reason.toString() }),
      );
    });
  const echoOf = (each: WebSocket) => {
    const said = randomUUID();
    const echoed = new Promise<boolean>((done) => {
      each.once('message', (data: Buffer) => done(data.toString() === said));
    });
    each.send(Buffer.from(said));

    return Promise.race([echoed, waited(3_000, false)]);
  };

  const heartbeat = (sandboxes: readonly string[]) =>
    served(app)
      .put(`/api/hosts/${host}`)
      .set(pool())
      .send({
        bootId: 'boot_1',
        name: 'build-box',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 2,
        sandboxes: sandboxes.map((id) => ({ id })),
        images: [
          {
            image: IMAGE,
            isDefault: true,
            harnesses: [{ id: 'dev', models: [] }],
          },
        ],
      })
      .expect(200);

  const editorTicket = async (person: string): Promise<Ticket> =>
    bodyOf<Ticket>(
      await served(app)
        .post('/api/editor-connections')
        .set(as(person))
        .send({ task: task() })
        .expect(201),
    );
  const editorSocket = (
    { sandboxId, holder }: Ticket,
    person: string,
    session?: string,
  ) =>
    socket(
      `/api/sandboxes/connect?sandbox=${sandboxId}&holder=${holder}`,
      as(person, session),
    );
  const editor = async (person: string, session?: string, ticket?: Ticket) => {
    const each = editorSocket(
      ticket ?? (await editorTicket(person)),
      person,
      session,
    );
    expect(await answerOf(each)).toBe(101);
    expect(await echoOf(each)).toBe(true);
    return each;
  };

  const forwardTicket = async (person: string): Promise<Ticket> =>
    bodyOf<Ticket>(
      await served(app)
        .post('/api/server-forwards')
        .set(as(person))
        .send({ task: task(), port: PORT })
        .expect(201),
    );
  const forwardSocket = (
    { sandboxId, holder }: Ticket,
    person: string,
    session?: string,
  ) =>
    socket(
      `/api/sandboxes/forward?sandbox=${sandboxId}&holder=${holder}&port=${PORT}`,
      as(person, session),
    );
  const forward = async (ticket: Ticket, person: string, session?: string) => {
    const each = forwardSocket(ticket, person, session);
    expect(await answerOf(each)).toBe(101);
    expect(await echoOf(each)).toBe(true);
    return each;
  };

  const holdersOf = async () =>
    (
      await db
        .select()
        .from(schema.sandbox)
        .where(eq(schema.sandbox.id, sandbox.sandboxId))
    ).flatMap(({ leases }) => leases.map((each) => each.holder));

  // Past the time for which an answer serves every connection of the person.
  const later = async () => {
    vi.setSystemTime(Date.now() + SHARED_FOR_MS);
    await heartbeat([sandbox.sandboxId]);
  };

  const suspend = () =>
    served(app)
      .put(`/api/workspaces/${team.slug}/members/${member}/suspension`)
      .set(as(team.owner.value))
      .expect(204);
  const leaveTeam = () =>
    db
      .delete(schema.teamMember)
      .where(
        and(
          eq(schema.teamMember.teamId, team.teamId.value),
          eq(schema.teamMember.userId, member),
        ),
      );
  const setRole = (role: 'admin' | 'member') =>
    db
      .update(schema.workspaceMember)
      .set({ role })
      .where(eq(schema.workspaceMember.userId, member));

  beforeAll(async () => {
    const read = async (headers: SessionHeaders) => {
      if (away) {
        throw new Error('the sessions cannot be read');
      }

      const id = headers[TEST_USER_HEADER];
      const { cookie } = headers;

      return typeof id === 'string' && !ended.has(String(cookie))
        ? { id, email: `${id}@example.com`, name: id }
        : null;
    };
    app = await openApp((module) =>
      module.overrideProvider(SESSION_READER).useValue({
        read,
        readBearer: async () => null,
      } satisfies SessionReaderPort),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `open-${randomUUID().slice(0, 8)}`,
    );
    host = `host-open-${randomUUID().slice(0, 8)}`;
    poolToken = `${'o'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
    await served(app)
      .post(
        `/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`,
      )
      .set(as(team.owner.value))
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'open', token: poolToken })
      .expect(201);
    await heartbeat([]);

    // The host sends back what it gets.
    const tunnel = new WebSocket(`ws://${base()}/api/hosts/${host}/tunnel`, {
      headers: pool(),
    });
    await answerOf(tunnel);
    tunnel.on('message', (data: Buffer) => {
      const { stream } = parsedAs<{ stream: string }>(data.toString());
      const back = new WebSocket(
        `ws://${base()}/api/hosts/${host}/tunnel/${stream}`,
        { headers: pool() },
      );
      back.on('message', (each: Buffer) => back.send(each));
    });

    await editorTicket(team.owner.value);
    sandbox = bodyOf(
      await served(app)
        .post('/api/hosts/claim')
        .set(pool())
        .send({ host, image: IMAGE })
        .expect(200),
    );
    const { sandboxId } = sandbox;
    await heartbeat([sandboxId]);
    await served(app)
      .put(`/api/sandboxes/${sandboxId}/ports`)
      .set({ authorization: `Bearer ${sandbox.sandboxToken}` })
      .send({
        ports: [
          {
            port: PORT,
            address: '127.0.0.1',
            process: 'node',
            command: ['node'],
            cwd: '/workspace',
            title: null,
          },
        ],
      })
      .expect(204);
  }, 60_000);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    // The configuration restores spies before each test.
    vi.spyOn(
      app.get<EditorSessionsPort>(EDITOR_SESSIONS),
      'renewEvery',
    ).mockReturnValue(RENEW_MS);
    vi.spyOn(
      app.get<ForwardSessionsPort>(FORWARD_SESSIONS),
      'renewEvery',
    ).mockReturnValue(RENEW_MS);
    await heartbeat([sandbox.sandboxId]);
    member = randomUUID();
    await db.insert(schema.user).values({
      id: member,
      name: 'Bea',
      email: `${member}@example.com`,
    });
    await db.insert(schema.workspaceMember).values({
      workspaceId: team.workspaceId.value,
      userId: member,
      role: 'member',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      userId: member,
    });
  });

  afterEach(() => {
    away = false;
    for (const each of opened.splice(0)) {
      each.terminate();
    }
    vi.useRealTimers();
  });

  afterAll(async () => {
    await deleteRunnersOf(db, team.workspaceId.value);
    await app.close();
  });

  it.each([
    ['is suspended', suspend],
    ['leaves the team', leaveTeam],
  ])(
    'closes the editor and the forward of a person who %s, and nobody else’s',
    async (_what, change) => {
      const lease = await editorTicket(member);
      const theirs = await editor(member, 'first', lease);
      const others = await editor(team.owner.value);
      const ticket = await forwardTicket(member);
      const page = await forward(ticket, member);
      const otherPage = await forward(
        await forwardTicket(team.owner.value),
        team.owner.value,
      );
      const closes = Promise.all([closeOf(theirs), closeOf(page)]);

      await change();
      await later();

      const closed = {
        code: 4403,
        reason: 'You do not have access to this sandbox now.',
      };
      expect(await closes).toEqual([closed, closed]);
      expect(await echoOf(others)).toBe(true);
      expect(await echoOf(otherPage)).toBe(true);
      expect(await answerOf(forwardSocket(ticket, member))).not.toBe(101);
      // The sandbox can become idle again.
      await eventually(async () =>
        (await holdersOf()).some((each) =>
          [lease.holder, ticket.holder].includes(each),
        )
          ? null
          : true,
      );
    },
    30_000,
  );

  it('asks for the access of now when a socket opens, whenever its ticket was given', async () => {
    const waiting = await editorTicket(member);
    const ticket = await forwardTicket(member);

    await suspend();

    expect(await answerOf(editorSocket(waiting, member))).toBe(403);
    expect(await answerOf(forwardSocket(ticket, member))).toBe(403);
  });

  it('closes what was opened with a session that ended, and leaves the other sessions of the person', async () => {
    const [first, second] = [
      await editor(member, 'first'),
      await editor(member, 'second'),
    ];
    const ticket = await forwardTicket(member);
    const firstPage = await forward(ticket, member, 'first');
    const secondPage = await forward(ticket, member, 'second');
    const closes = Promise.all([closeOf(first), closeOf(firstPage)]);

    ended.add(`session=${member}-first`);
    await later();

    const closed = {
      code: 4401,
      reason: 'Your session ended. Please sign in, and connect again.',
    };
    expect(await closes).toEqual([closed, closed]);
    expect(await echoOf(second)).toBe(true);
    expect(await echoOf(secondPage)).toBe(true);
  }, 30_000);

  it('says it cannot check, and not that the session ended, while the sessions cannot be read', async () => {
    const waiting = await editorTicket(member);
    const ticket = await forwardTicket(member);
    const page = await forward(ticket, member);

    away = true;
    expect(await answerOf(editorSocket(waiting, member))).toBe(503);
    expect(await answerOf(forwardSocket(ticket, member))).toBe(503);
    await later();
    await waited(3 * RENEW_MS);
    expect(await echoOf(page)).toBe(true);

    away = false;
    expect(await answerOf(forwardSocket(ticket, member))).toBe(101);
  }, 30_000);

  it('gives a forward its lease again when it ran out while the connection stayed', async () => {
    const ticket = await forwardTicket(member);
    const page = await forward(ticket, member);
    await db
      .update(schema.sandbox)
      .set({ leases: [] })
      .where(eq(schema.sandbox.id, sandbox.sandboxId));

    await eventually(async () =>
      (await holdersOf()).includes(ticket.holder) ? true : null,
    );

    expect(await echoOf(page)).toBe(true);
  }, 30_000);

  it('leaves the connections of a person who still has access', async () => {
    await setRole('admin');
    const theirs = await editor(member);
    const page = await forward(await forwardTicket(member), member);

    // A member of the team may still open it with the lower role.
    await setRole('member');

    for (let again = 0; again < 3; again += 1) {
      await later();
      await waited(3 * RENEW_MS);
      expect(await echoOf(theirs)).toBe(true);
      expect(await echoOf(page)).toBe(true);
    }
  }, 30_000);

  it('closes the editor of an admin outside the team who becomes a member', async () => {
    await leaveTeam();
    await setRole('admin');
    const theirs = await editor(member);
    const closes = closeOf(theirs);

    await setRole('member');
    await later();

    expect((await closes).code).toBe(4403);
  }, 30_000);

  it('ends the run stream of a person who may not watch the run any more, at the next keepalive', async () => {
    const runId = randomUUID();
    await db.insert(schema.run).values({
      ...requestedBySpec(runId),
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      state: 'queued',
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Plan the migration.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });
    const watching = async (person: string) => {
      const answer = await new Promise<IncomingMessage>((done) => {
        get(
          `http://${base()}/api/runs/${runId}/stream`,
          { headers: as(person) },
          done,
        );
      });
      const on = { heard: '', ended: false, answer };
      answer.on('data', (data: Buffer) => {
        on.heard += data.toString();
      });
      answer.on('end', () => {
        on.ended = true;
      });
      expect(answer.statusCode).toBe(200);
      return on;
    };
    const theirs = await watching(member);
    const others = await watching(team.owner.value);

    await suspend();
    await eventually(async () => (theirs.ended ? true : null), 30_000);
    app.get<RunStreamPort>(RUN_STREAM).publish(runId, [
      {
        attempt: 1,
        seq: 1,
        type: 'output',
        at: new Date().toISOString(),
        message: 'the next line',
      },
    ]);
    await eventually(async () =>
      others.heard.includes('the next line') ? true : null,
    );

    expect(theirs.heard).not.toContain('the next line');
    expect(others.ended).toBe(false);
    others.answer.destroy();
  }, 60_000);

  it('ends the live stream of a suspended person within a minute, and nobody else’s', async () => {
    const theirs = watchedLive(app, member);
    const others = watchedLive(app, team.owner.value);
    await eventually(async () =>
      theirs.of('ready').length > 0 && others.of('ready').length > 0
        ? true
        : null,
    );

    await suspend();
    await eventually(async () => (theirs.ended() ? true : null), 60_000);

    expect(others.ended()).toBe(false);
    others.close();
  }, 90_000);
});
