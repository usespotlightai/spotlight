import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq } from 'drizzle-orm';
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
import * as schema from './support/schema';
import { seatTeam } from './support/team';

interface Settings {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly avatar: { readonly shape: string; readonly color: string };
  readonly harness: string | null;
  readonly model: string | null;
  readonly tools: readonly string[];
  readonly tasks: { readonly lines: readonly string[] };
  readonly monthlyCeiling: number;
  readonly paused: boolean;
  readonly managedBy: string;
  readonly rights: {
    readonly describes: boolean;
    readonly limits: boolean;
    readonly pauses: boolean;
  };
}

describe('the agents of a team, in the app (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;

  const http = (
    user: string,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) =>
    served(app)[method](`/api/${path}`).set(TEST_USER_HEADER, user).send(body);

  const added = async (name: string, by = seat.member): Promise<Settings> =>
    bodyOf<Settings>(
      await http(by, 'post', `teams/${team}/agents`, { name }).expect(201),
    );

  const readBy = async (user: string, id: string): Promise<Settings> =>
    bodyOf<Settings>(await http(user, 'get', `agents/${id}`).expect(200));

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    team = `named-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, team);
  });

  afterEach(async () => {
    await db.delete(schema.agent).where(eq(schema.agent.workspaceId, team));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, team));
    await seat.unseat();
  });

  it('lets a member add one, with a free avatar and the default limits', async () => {
    const juno = await added('Juno');
    const ada = await added('Ada');

    expect(juno).toMatchObject({
      key: 'juno',
      tools: [],
      tasks: { lines: [], file: 'automatic', maxOpen: 2 },
      monthlyCeiling: 50,
      paused: false,
      managedBy: 'app',
      rights: { describes: true, limits: false, pauses: true },
    });
    expect(ada.avatar.shape).not.toBe(juno.avatar.shape);
    expect(ada.avatar.color).not.toBe(juno.avatar.color);

    const listed = bodyOf<Settings[]>(
      await http(seat.member, 'get', `workspaces/${team}/agents`).expect(200),
    );

    expect(listed.map((each) => each.name)).toEqual(['Juno', 'Ada']);
  });

  it('refuses a name that another agent has, whatever its case, and a reserved one', async () => {
    await added('Juno');
    await http(seat.member, 'post', `teams/${team}/agents`, {
      name: 'JUNO',
    }).expect(409);
    await http(seat.member, 'post', `teams/${team}/agents`, {
      name: 'here',
    }).expect(422);
    await http(seat.member, 'post', `teams/${team}/agents`, {
      name: 7,
    }).expect(400);
  });

  it('refuses an eleventh, also when several are added at once', async () => {
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, at) =>
        http(seat.member, 'post', `teams/${team}/agents`, {
          name: `Agent${at}`,
        }),
      ),
    );

    expect(answers.filter((each) => each.status === 201)).toHaveLength(10);
    expect(answers.filter((each) => each.status === 409)).toHaveLength(2);
  });

  it('lets a member describe one, and only an admin limit or delete it', async () => {
    const { id } = await added('Juno');

    const renamed = bodyOf<Settings>(
      await http(seat.member, 'patch', `agents/${id}`, {
        name: 'Ada',
        harness: 'codex',
        model: 'gpt-5.2',
      }).expect(200),
    );

    expect(renamed).toMatchObject({
      key: 'juno',
      name: 'Ada',
      harness: 'codex',
      model: 'gpt-5.2',
    });

    const other = bodyOf<Settings>(
      await http(seat.member, 'patch', `agents/${id}`, {
        harness: 'claude-code',
      }).expect(200),
    );

    expect(other.model).toBeNull();

    await http(seat.member, 'patch', `agents/${id}`, {
      tools: ['sentry'],
    }).expect(403);
    await http(seat.member, 'delete', `agents/${id}`).expect(403);

    const limited = bodyOf<Settings>(
      await http(seat.owner, 'patch', `agents/${id}`, {
        tools: ['sentry'],
        lines: ['delivery'],
        monthlyCeiling: 80,
      }).expect(200),
    );

    expect(limited).toMatchObject({
      tools: ['sentry'],
      tasks: { lines: ['delivery'] },
      monthlyCeiling: 80,
      rights: { limits: true },
    });

    await http(seat.owner, 'delete', `agents/${id}`).expect(204);
    await http(seat.owner, 'get', `agents/${id}`).expect(404);
  });

  it('keeps the pause of an agent that moves to Terraform, and lets the app only pause it from then on', async () => {
    const { id } = await added('Juno');

    await http(seat.member, 'put', `agents/${id}/pause`).expect(204);

    const imported = await http(
      seat.owner,
      'get',
      `v1/resources/workspaces/${team}/agents/import?address=team/juno`,
    ).expect(200);

    expect(bodyOf<Settings>(imported)).toMatchObject({ id, managedBy: 'app' });

    await http(seat.owner, 'put', `v1/resources/agents/${id}`, {
      key: 'juno',
      name: 'Juno',
      harness: 'claude-code',
    })
      .set('If-Match', String(imported.headers.etag))
      .expect(200);

    expect(await readBy(seat.owner, id)).toMatchObject({
      paused: true,
      managedBy: 'terraform',
      rights: { describes: false, limits: false, pauses: true },
    });

    await http(seat.owner, 'patch', `agents/${id}`, { role: 'x' }).expect(403);
    await http(seat.owner, 'delete', `agents/${id}`).expect(403);
    await http(seat.member, 'delete', `agents/${id}/pause`).expect(204);
    expect(await readBy(seat.member, id)).toMatchObject({ paused: false });
  });

  it('shows nothing to somebody outside the workspace', async () => {
    const { id } = await added('Juno');
    const stranger = `stranger-${randomUUID().slice(0, 8)}`;

    await db.insert(schema.user).values({
      id: stranger,
      name: 'Stranger',
      email: `${stranger}@example.test`,
      emailVerified: true,
    });

    try {
      await http(stranger, 'get', `agents/${id}`).expect(404);
      await http(stranger, 'get', `workspaces/${team}/agents`).expect(404);
      await http(stranger, 'put', `agents/${id}/pause`).expect(404);
    } finally {
      await db.delete(schema.user).where(eq(schema.user.id, stranger));
    }
  });
});
