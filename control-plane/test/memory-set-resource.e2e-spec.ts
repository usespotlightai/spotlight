import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { eq, inArray } from 'drizzle-orm';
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
import {
  conformsAsResource,
  type ResourceFixture,
} from './support/resource-conformance';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const RETRIES = 'Uploads retry in the request, not from a queue.\n';

const TEAM_SET = {
  files: { 'upload-retries': RETRIES },
};

const seated = async (app: INestApplication): Promise<ResourceFixture> => {
  const db = app.get<DrizzleDatabase>(DRIZZLE);
  const workspaceId = `memories-${randomUUID().slice(0, 8)}`;
  const seat = await seatTeam(db, workspaceId);

  return {
    admin: seat.owner,
    viewer: seat.member,
    collection: `/api/v1/resources/teams/${workspaceId}/memory-sets`,
    item: (id) => `/api/v1/resources/memory-sets/${id}`,
    importing: (address) =>
      `/api/v1/resources/workspaces/${workspaceId}/memory-sets/import?address=${encodeURIComponent(address)}`,
    listing: (workspaceId) =>
      `/api/v1/resources/workspaces/${workspaceId}/memory-sets`,
    workspaceOf: () => workspaceId,
    address: 'team',
    valid: TEAM_SET,
    changed: {
      files: {
        'upload-retries': RETRIES,
        queues: 'Queues drain oldest first.\n',
      },
    },
    changedAgain: {
      files: { queues: 'Queues drain oldest first.\n' },
    },
    invalid: {
      body: { files: { notes: '---\nowner: maya\n---\nKeep it short.\n' } },
      path: 'files.notes',
    },
    close: async () => {
      await db
        .delete(schema.idempotentCreate)
        .where(
          inArray(schema.idempotentCreate.scope, [
            `person:${seat.owner}`,
            `person:${seat.member}`,
          ]),
        );
      await seat.unseat();
    },
  };
};

conformsAsResource({ kind: 'memory-set', open: seated });

interface Revision {
  readonly revisionId: string;
  readonly key: string;
  readonly content: string;
  readonly stoodUntil: string | null;
}

describe('a memory set, applied through the resource API (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let fixture: ResourceFixture;
  let teamId: string;

  const create = (body: object) =>
    served(app)
      .post(fixture.collection)
      .set(TEST_USER_HEADER, fixture.admin)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const update = (id: string, version: number, body: object) =>
    served(app)
      .put(fixture.item(id))
      .set(TEST_USER_HEADER, fixture.admin)
      .set('If-Match', `"${version}"`)
      .send(body);

  const standing = async (asOf?: Date): Promise<Revision[]> =>
    bodyOf<Revision[]>(
      await served(app)
        .get(`/api/teams/${teamId}/memories`)
        .query(asOf ? { asOf: asOf.toISOString() } : {})
        .set(TEST_USER_HEADER, fixture.admin)
        .expect(200),
    );

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    fixture = await seated(app);
    teamId = fixture.collection.split('/')[5] ?? '';
  });

  afterEach(async () => {
    await fixture.close();
  });

  it('keeps the revision of a file an apply leaves unchanged, and brings in a new one for a changed file', async () => {
    const made = bodyOf<{ id: string; version: number }>(
      await create(TEAM_SET).expect(201),
    );
    const first = firstOf(await standing());

    const between = new Date();
    await update(made.id, made.version, {
      files: {
        'upload-retries': RETRIES,
        queues: 'Queues drain oldest first.\n',
      },
    }).expect(200);
    const kept = (await standing()).find(
      (each) => each.key === 'upload-retries',
    );

    expect(kept?.revisionId).toBe(first?.revisionId);

    await update(made.id, made.version + 1, {
      files: { 'upload-retries': 'Uploads retry from a queue.\n' },
    }).expect(200);

    const now = await standing();

    expect(now.map((each) => each.key)).toEqual(['upload-retries']);
    expect(firstOf(now)?.revisionId).not.toBe(first?.revisionId);
    expect(firstOf(now)?.content).toBe('Uploads retry from a queue.\n');
    expect(
      (await standing(between)).map((each) => [each.key, each.content]),
    ).toEqual([['upload-retries', RETRIES]]);
  });

  it('refuses a second memory set at the same place with a conflict, leaving the first as it was', async () => {
    await create(TEAM_SET).expect(201);

    const second = await create({
      files: { queues: 'Queues drain oldest first.\n' },
    }).expect(409);

    expect(JSON.stringify(second.body)).toContain('already');
    expect((await standing()).map((each) => each.key)).toEqual([
      'upload-retries',
    ]);
  });

  it('closes every revision when the set is deleted, and keeps them readable as of before', async () => {
    const made = bodyOf<{ id: string; version: number }>(
      await create(TEAM_SET).expect(201),
    );
    const before = new Date();

    await served(app)
      .delete(fixture.item(made.id))
      .set(TEST_USER_HEADER, fixture.admin)
      .set('If-Match', `"${made.version}"`)
      .expect(204);

    expect(await standing()).toEqual([]);
    expect((await standing(before)).map((each) => each.key)).toEqual([
      'upload-retries',
    ]);
    expect(
      await db
        .select({ until: schema.memoryRevision.stoodUntil })
        .from(schema.memoryRevision)
        .where(eq(schema.memoryRevision.teamId, teamId)),
    ).toEqual([{ until: expect.any(Date) as unknown }]);
  });

  it('is not writable when Spotlight cannot read the folder it names, and says so', async () => {
    const made = await create({
      source: { repository: 'acme/handbook', path: 'memory/team' },
      ...TEAM_SET,
    }).expect(201);

    expect(made.body).toMatchObject({
      writable: false,
      warnings: [
        {
          path: 'source',
          message:
            'files do not match acme/handbook/memory/team, so Spotlight cannot add memories here',
          severity: 'warning',
        },
      ],
    });
  });

  it('checks a definition as a plan does, warning about an unknown line or station and an unreadable folder, which apply refuses', async () => {
    const check = (body: object) =>
      served(app)
        .post(`${fixture.collection}/check`)
        .set(TEST_USER_HEADER, fixture.admin)
        .send(body)
        .expect(200);

    expect(
      bodyOf<{ problems: unknown[]; warnings: unknown[] }>(
        await check({ line: 'nowhere', ...TEAM_SET }),
      ),
    ).toEqual({
      problems: [],
      warnings: [
        expect.objectContaining({ path: 'line', severity: 'warning' }),
      ],
    });
    expect(
      bodyOf<{ problems: unknown[]; warnings: unknown[] }>(
        await check({ line: 'Not A Key', ...TEAM_SET }),
      ).problems,
    ).toEqual([expect.objectContaining({ path: 'line', severity: 'error' })]);
    expect(
      bodyOf<{ errors: unknown[] }>(
        await create({ line: 'nowhere', ...TEAM_SET }).expect(422),
      ).errors,
    ).toEqual([expect.objectContaining({ path: 'line' })]);
    expect(
      bodyOf<{ problems: unknown[]; warnings: unknown[] }>(
        await check({
          source: { repository: 'acme/handbook', path: 'memory/team' },
          ...TEAM_SET,
        }),
      ),
    ).toEqual({
      problems: [],
      warnings: [
        expect.objectContaining({ path: 'source', severity: 'warning' }),
      ],
    });
  });
});
