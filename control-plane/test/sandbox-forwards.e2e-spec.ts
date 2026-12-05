import { randomUUID } from 'node:crypto';

import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import type { INestApplication } from '@nestjs/common';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { MAX_STREAMS_PER_FORWARD } from '@runners/presentation/websocket/sandbox-forward.gateway';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf, parsedAs } from './support/body';
import { eventually } from './support/eventually';
import { httpServerOf, addressOf } from './support/http-server';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const IMAGE = 'ghcr.io/acme/runner:main';

const LOGIN = 'login-token-of-ada';

const VITE = {
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'node_modules/.bin/vite'],
  cwd: '/workspace/web',
  title: 'Widgets',
};

const tokenOf = (seed: string): string =>
  `${seed.repeat(8)}${randomUUID().replaceAll('-', '')}`;

interface Forward {
  readonly sandboxId: string;
  readonly holder: string;
  readonly port: number;
}

interface Asked {
  readonly stream: string;
  readonly sandboxId: string;
  readonly port?: number;
  readonly start?: boolean;
}

const API = {
  port: 3000,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'dist/main.js'],
  cwd: '/workspace/api',
  title: null,
};

describe('sandbox forwards (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Awaited<ReturnType<typeof createTeam>> | undefined;
  let host: string;
  let poolToken: string;
  const opened: WebSocket[] = [];

  const http = () => served(app);

  const base = () => `ws://127.0.0.1:${addressOf(httpServerOf(app)).port}`;

  const socket = (path: string, headers: Record<string, string> = {}) => {
    const each = new WebSocket(`${base()}${path}`, { headers });
    opened.push(each);
    return each;
  };

  const refusal = (each: WebSocket) =>
    new Promise<number>((done, failed) => {
      each.once('unexpected-response', (_request, response) =>
        done(response.statusCode ?? 0),
      );
      each.once('open', () => failed(new Error('the socket opened')));
    });

  const opening = (each: WebSocket) =>
    new Promise<void>((done, failed) => {
      each.once('open', () => done());
      each.once('unexpected-response', (_request, response) =>
        failed(new Error(`refused with ${response.statusCode}`)),
      );
    });

  const owner = () => ({ [TEST_USER_HEADER]: present(team).owner.value });

  const taskId = () => present(team).list.id.value;

  const key = () => `work/task-${taskId()}`;

  const asking = (
    body: Record<string, unknown>,
    headers: Record<string, string> = owner(),
  ) => http().post('/api/server-forwards').set(headers).send(body);

  const forwardOf = async (
    port = VITE.port,
    headers?: Record<string, string>,
  ): Promise<Forward> =>
    bodyOf<Forward>(
      await asking({ task: taskId(), port }, headers).expect(201),
    );

  const forwarding = (
    forward: Forward,
    headers: Record<string, string> = owner(),
  ) =>
    socket(
      `/api/sandboxes/forward?sandbox=${forward.sandboxId}&holder=${forward.holder}&port=${forward.port}`,
      headers,
    );

  const sandboxOf = async () => {
    const rows = await db
      .select()
      .from(schema.sandbox)
      .where(eq(schema.sandbox.key, key()));

    return rows.find((each) => each.state !== 'gone') ?? null;
  };

  const heartbeat = (sandboxes: string[] = []) =>
    http()
      .put(`/api/hosts/${host}`)
      .set('Authorization', `Bearer ${poolToken}`)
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
      });

  const listening = async (ports: readonly (typeof VITE)[] = [VITE]) =>
    (await claimedListening(ports)).sandboxId;

  const claimedListening = async (ports: readonly (typeof VITE)[] = [VITE]) => {
    const editor = bodyOf<{ sandboxId: string; holder: string }>(
      await http()
        .post('/api/editor-connections')
        .set(owner())
        .send({ task: taskId() })
        .expect(201),
    );
    const claimed = bodyOf<{ sandboxId: string; sandboxToken: string }>(
      await http()
        .post('/api/hosts/claim')
        .set('Authorization', `Bearer ${poolToken}`)
        .send({ host, image: IMAGE })
        .expect(200),
    );
    expect(claimed.sandboxId).toBe(editor.sandboxId);
    await heartbeat([claimed.sandboxId]).expect(200);
    await http()
      .put(`/api/sandboxes/${claimed.sandboxId}/ports`)
      .set('Authorization', `Bearer ${claimed.sandboxToken}`)
      .send({ ports })
      .expect(204);

    return claimed;
  };

  const keeping = (
    claimed: { sandboxId: string; sandboxToken: string },
    servers: readonly object[],
  ) =>
    http()
      .put(`/api/sandboxes/${claimed.sandboxId}/servers`)
      .set('Authorization', `Bearer ${claimed.sandboxToken}`)
      .send({ servers });

  const serversOfTask = async () =>
    bodyOf<{ port: number; label: string | null; state: string }[]>(
      await http()
        .get(
          `/api/teams/${present(team).teamId.value}/tasks/${taskId()}/servers`,
        )
        .set(owner())
        .expect(200),
    );

  const starting = (port: number) =>
    http()
      .post('/api/server-starts')
      .set(owner())
      .send({ task: taskId(), port });

  beforeAll(async () => {
    app = await openApp((module) =>
      module.overrideProvider(SESSION_READER).useValue({
        read: async (headers): Promise<AuthenticatedUser | null> => {
          const id = headers[TEST_USER_HEADER];
          return typeof id === 'string'
            ? { id, email: `${id}@example.com`, name: id }
            : null;
        },
        readBearer: async (token): Promise<AuthenticatedUser | null> =>
          token === LOGIN && team !== undefined
            ? {
                id: team.owner.value,
                email: 'ada@example.com',
                name: 'Ada',
              }
            : null,
      } satisfies SessionReaderPort),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `forwards-${randomUUID().slice(0, 8)}`,
    );
    host = `host-forwards-${randomUUID().slice(0, 8)}`;
    poolToken = tokenOf('f');
    await http()
      .post(
        `/api/v1/resources/workspaces/${present(team).workspaceId.value}/runner-pools`,
      )
      .set(TEST_USER_HEADER, present(team).owner.value)
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'forwards', token: poolToken })
      .expect(201);
    await heartbeat().expect(200);
  }, 60_000);

  afterEach(async () => {
    for (const each of opened.splice(0)) {
      if (each.readyState === WebSocket.OPEN) {
        each.terminate();
      }
    }
    await db
      .delete(schema.sandboxPorts)
      .where(
        eq(schema.sandboxPorts.workspaceId, present(team).workspaceId.value),
      );
    await db
      .delete(schema.keptServers)
      .where(
        eq(schema.keptServers.workspaceId, present(team).workspaceId.value),
      );
    await db
      .delete(schema.sandbox)
      .where(eq(schema.sandbox.workspaceId, present(team).workspaceId.value));
  });

  afterAll(async () => {
    await deleteRunnersOf(db, present(team).workspaceId.value);
    await app.close();
  });

  it('forwards nothing with no session, for a person outside the workspace, without a task and a port, or with no server on the port', async () => {
    await asking({ task: taskId(), port: VITE.port }, {}).expect(401);
    await asking(
      { task: taskId(), port: VITE.port },
      { [TEST_USER_HEADER]: randomUUID() },
    ).expect(404);
    await asking({ port: VITE.port }).expect(400);
    await asking({ task: taskId(), port: '5173' }).expect(400);
    await asking({ task: taskId(), port: VITE.port }).expect(404);

    await listening();

    await asking({ task: taskId(), port: 6006 }).expect(404);
  });

  it('holds the sandbox with one forward lease of the person and the port, with a session or a login token', async () => {
    const sandboxId = await listening();
    const login = { authorization: `Bearer ${LOGIN}` };

    const first = await forwardOf();
    expect(first).toMatchObject({ sandboxId, port: VITE.port });
    expect(await forwardOf(VITE.port, login)).toEqual(first);

    const held = await eventually(async () => {
      const found = await sandboxOf();
      return found?.leases.some((each) => each.kind === 'forward')
        ? found
        : null;
    });
    expect(held.leases.filter((each) => each.kind === 'forward')).toEqual([
      expect.objectContaining({
        holder: first.holder,
        person: present(team).owner.value,
        port: VITE.port,
      }),
    ]);
  });

  it('refuses a socket with no session, another site’s page, no port, an unknown lease, a listening port the lease does not forward, or another person', async () => {
    await listening([VITE, { ...VITE, port: 6006 }]);
    const forward = await forwardOf();

    expect(await refusal(forwarding(forward, {}))).toBe(401);
    expect(
      await refusal(
        forwarding(forward, {
          ...owner(),
          origin: 'https://elsewhere.example',
        }),
      ),
    ).toBe(403);
    expect(
      await refusal(
        socket(
          `/api/sandboxes/forward?sandbox=${forward.sandboxId}&holder=${forward.holder}`,
          owner(),
        ),
      ),
    ).toBe(400);
    expect(
      await refusal(forwarding({ ...forward, holder: randomUUID() })),
    ).toBe(404);
    expect(await refusal(forwarding({ ...forward, port: 6006 }))).toBe(404);
    expect(
      await refusal(forwarding(forward, { [TEST_USER_HEADER]: randomUUID() })),
    ).toBe(404);
  });

  it('refuses a socket with 429 while the forward has its most open connections', async () => {
    await listening();
    const forward = await forwardOf();

    const held = Array.from({ length: MAX_STREAMS_PER_FORWARD }, () =>
      forwarding(forward),
    );
    await Promise.all(held.map((each) => opening(each)));

    expect(await refusal(forwarding(forward))).toBe(429);
  });

  it('pipes each socket of one lease to its own stream of the server’s port on the host', async () => {
    const tunnel = socket(`/api/hosts/${host}/tunnel`, {
      authorization: `Bearer ${poolToken}`,
    });
    await opening(tunnel);
    const asks: Asked[] = [];
    tunnel.on('message', (data: Buffer) => {
      asks.push(parsedAs<Asked>(data.toString()));
    });

    const sandboxId = await listening();
    const forward = await forwardOf();

    const echo = async (text: string) => {
      const viewer = forwarding(forward);
      const echoed = new Promise<string>((done) =>
        viewer.once('message', (data: Buffer) => done(data.toString())),
      );
      await opening(viewer);
      viewer.send(Buffer.from(text));

      const asked = await eventually(async () => asks.shift() ?? null);
      expect(asked).toMatchObject({ sandboxId, port: VITE.port });

      const back = socket(`/api/hosts/${host}/tunnel/${asked.stream}`, {
        authorization: `Bearer ${poolToken}`,
      });
      back.on('message', (data: Buffer) => back.send(data));
      await opening(back);

      return { viewer, back, echoed: await echoed };
    };

    const first = await echo('GET / HTTP/1.1\r\n\r\n');
    const second = await echo('GET /@vite/client HTTP/1.1\r\n\r\n');

    expect(first.echoed).toBe('GET / HTTP/1.1\r\n\r\n');
    expect(second.echoed).toBe('GET /@vite/client HTTP/1.1\r\n\r\n');

    first.back.close();
    const closed = await new Promise<number>((done) =>
      first.viewer.once('close', (code) => done(code)),
    );
    expect(closed).toBe(1000);
    expect(second.viewer.readyState).toBe(WebSocket.OPEN);
    tunnel.close();
  });

  it('keeps the servers a sandbox reports, and lists one that does not listen as stopped', async () => {
    const claimed = await claimedListening();

    await keeping(claimed, [{ ...VITE, port: 'x' }]).expect(400);
    await keeping(claimed, [{ ...VITE, label: 'a'.repeat(61) }]).expect(422);
    await keeping({ ...claimed, sandboxToken: tokenOf('x') }, []).expect(404);
    await keeping(claimed, [
      { ...VITE, label: 'Web app' },
      { ...API, label: null },
    ]).expect(204);

    expect(await serversOfTask()).toEqual([
      { ...VITE, label: 'Web app', state: 'running' },
      { ...API, label: null, state: 'stopped' },
    ]);
  });

  it('starts a stopped kept server through the host, and starts none on a port it did not keep', async () => {
    const tunnel = socket(`/api/hosts/${host}/tunnel`, {
      authorization: `Bearer ${poolToken}`,
    });
    await opening(tunnel);
    const asks: Asked[] = [];
    tunnel.on('message', (data: Buffer) => {
      asks.push(parsedAs<Asked>(data.toString()));
    });
    const claimed = await claimedListening();
    await keeping(claimed, [{ ...API, label: null }]).expect(204);

    await starting(6006).expect(404);
    await starting(VITE.port).expect(404);

    const started = starting(API.port).then((response) => response);
    const asked = await eventually(async () => asks.shift() ?? null);
    expect(asked).toMatchObject({
      sandboxId: claimed.sandboxId,
      port: API.port,
      start: true,
    });
    const back = socket(`/api/hosts/${host}/tunnel/${asked.stream}`, {
      authorization: `Bearer ${poolToken}`,
    });
    await opening(back);
    back.send(Buffer.from('{"started":true}\n'));
    back.close();

    const response = await started;
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ outcome: 'started' });
    tunnel.close();
  });

  it('opens a new sandbox for a kept server whose sandbox is gone, which reads the servers it starts again', async () => {
    const claimed = await claimedListening();
    await keeping(claimed, [{ ...API, label: 'API' }]).expect(204);
    await db
      .update(schema.sandbox)
      .set({ state: 'gone', goneAt: new Date() })
      .where(eq(schema.sandbox.id, claimed.sandboxId));

    expect(bodyOf(await starting(API.port).expect(201))).toEqual({
      outcome: 'opening',
    });
    const requested = await sandboxOf();
    expect(requested?.id).not.toBe(claimed.sandboxId);
    expect(await serversOfTask()).toEqual([
      { ...API, label: 'API', state: 'stopped' },
    ]);

    const next = bodyOf<{ sandboxId: string; sandboxToken: string }>(
      await http()
        .post('/api/hosts/claim')
        .set('Authorization', `Bearer ${poolToken}`)
        .send({ host, image: IMAGE })
        .expect(200),
    );
    expect(next.sandboxId).toBe(requested?.id);
    await heartbeat([next.sandboxId]).expect(200);

    await http()
      .get(`/api/sandboxes/${next.sandboxId}/servers`)
      .set('Authorization', `Bearer ${tokenOf('x')}`)
      .expect(404);
    expect(
      bodyOf(
        await http()
          .get(`/api/sandboxes/${next.sandboxId}/servers`)
          .set('Authorization', `Bearer ${next.sandboxToken}`)
          .expect(200),
      ),
    ).toEqual({ servers: [{ ...API, label: 'API' }] });
    expect(bodyOf(await starting(API.port).expect(201))).toEqual({
      outcome: 'opening',
    });
  });
});
