import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { type SeededMemory, seedMemory } from './support/memories';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface Listed {
  readonly revisionId: string;
  readonly setId: string;
  readonly key: string;
  readonly body: string;
  readonly content: string;
  readonly scope: string;
  readonly repository: string | null;
  readonly paths: readonly string[];
  readonly file: { readonly repository: string; readonly path: string } | null;
  readonly writable: boolean;
  readonly stoodFrom: string;
  readonly stoodUntil: string | null;
  readonly runs: number;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
const LINE = randomUUID();
const STATION = randomUUID();

const memories = () => `/api/teams/${team.teamId.value}/memories`;

const listing = async (query = '', as = team.owner.value) =>
  bodyOf<Listed[]>(
    await served(app).get(`${memories()}${query}`).set(TEST_USER_HEADER, as),
  );

const writing = (memory: Omit<SeededMemory, 'workspaceId' | 'teamId'>) =>
  seedMemory(db, {
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    ...memory,
  });

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `memory-${randomUUID().slice(0, 8)}`,
  );
  await db.insert(schema.line).values({
    id: LINE,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: LINE,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: STATION,
      workspaceId: team.workspaceId.value,
      lineId: LINE,
      key: 'implementation',
      name: 'Implementation',
      position: 1,
      kind: 'work',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: LINE,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);
  await db
    .insert(schema.lineRepository)
    .values({ lineId: LINE, repository: 'acme/api' });
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('the team’s memory', () => {
  const EARLIER = new Date(Date.now() - 3_600_000);

  beforeAll(async () => {
    await writing({
      name: 'branch-names',
      body: 'Name branches after the ticket.',
      stoodFrom: EARLIER,
    });
    await writing({
      name: 'squash',
      body: 'Delivery squashes its merges.',
      line: { key: 'delivery', id: LINE },
      stoodFrom: EARLIER,
    });
    await writing({
      name: 'upload-retries',
      body: 'Uploads retry in the request, not from a queue.',
      line: { key: 'delivery', id: LINE },
      station: { key: 'implementation', id: STATION },
      repository: 'acme/api',
      paths: ['src/uploads'],
      source: {
        repository: 'acme/handbook',
        path: 'memory/delivery/implementation',
      },
    });
  });

  it('lists every memory file that stands, by its key, the file byte for byte', async () => {
    const listed = await listing();

    expect(listed.map((each) => each.key).sort()).toEqual([
      'branch-names',
      'delivery/implementation/upload-retries',
      'delivery/squash',
    ]);
    expect(
      listed.find(
        (each) => each.key === 'delivery/implementation/upload-retries',
      ),
    ).toMatchObject({
      scope: 'station',
      repository: 'acme/api',
      paths: ['src/uploads'],
      stoodUntil: null,
      runs: 0,
      content: expect.stringContaining('repository: acme/api') as unknown,
    });
  });

  it('names each memory’s file in its set’s source folder, and whether Spotlight can propose changes there', async () => {
    const listed = await listing();

    expect(
      listed.find(
        (each) => each.key === 'delivery/implementation/upload-retries',
      ),
    ).toMatchObject({
      file: {
        repository: 'acme/handbook',
        path: 'memory/delivery/implementation/upload-retries.md',
      },
      writable: true,
    });
    expect(listed.find((each) => each.key === 'branch-names')).toMatchObject({
      file: null,
      writable: false,
    });
  });

  it('lists the team’s memory sets, where each applies and which folder sends its files', async () => {
    const sets = bodyOf<
      {
        readonly line: string | null;
        readonly station: string | null;
        readonly source: { repository: string; path: string } | null;
        readonly writable: boolean;
        readonly warnings: readonly unknown[];
      }[]
    >(
      await served(app)
        .get(`/api/teams/${team.teamId.value}/memory-sets`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(
      sets.map(({ line, station, source, writable, warnings }) => ({
        line,
        station,
        source,
        writable,
        warnings,
      })),
    ).toEqual([
      {
        line: 'delivery',
        station: 'implementation',
        source: {
          repository: 'acme/handbook',
          path: 'memory/delivery/implementation',
        },
        writable: true,
        warnings: [],
      },
      {
        line: 'delivery',
        station: null,
        source: null,
        writable: false,
        warnings: [],
      },
      {
        line: null,
        station: null,
        source: null,
        writable: false,
        warnings: [],
      },
    ]);
  });

  it('narrows the list by line, station, repository and words', async () => {
    const keys = async (query: string) =>
      (await listing(query)).map((each) => each.key).sort();

    expect(await keys('?line=delivery')).toEqual([
      'delivery/implementation/upload-retries',
      'delivery/squash',
    ]);
    expect(await keys('?line=delivery&station=implementation')).toEqual([
      'delivery/implementation/upload-retries',
    ]);
    expect(await keys('?repository=acme/api')).toEqual([
      'delivery/implementation/upload-retries',
    ]);
    expect(await keys('?search=SQUASHES%20merges')).toEqual([
      'delivery/squash',
    ]);
  });

  it('lists what stood at a time, and refuses what is not a time', async () => {
    const then = new Date(EARLIER.getTime() + 1_000).toISOString();

    expect(
      (await listing(`?asOf=${encodeURIComponent(then)}`))
        .map((each) => each.key)
        .sort(),
    ).toEqual(['branch-names', 'delivery/squash']);
    expect(
      (
        await served(app)
          .get(`${memories()}?asOf=yesterday`)
          .set(TEST_USER_HEADER, team.owner.value)
      ).status,
    ).toBe(422);
  });

  it('knows no memory of another team', async () => {
    const other = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `other-${randomUUID().slice(0, 8)}`,
    );
    await seedMemory(db, {
      workspaceId: other.workspaceId.value,
      teamId: other.teamId.value,
      name: 'ours-alone',
      body: 'Ours alone.',
    });

    expect((await listing()).some((each) => each.key === 'ours-alone')).toBe(
      false,
    );
  });

  it('shows nothing to anyone outside the team’s workspace', async () => {
    const stranger = randomUUID();
    await db.insert(schema.user).values({
      id: stranger,
      name: 'Cy',
      email: `${stranger}@example.com`,
    });

    const read = await served(app)
      .get(memories())
      .set(TEST_USER_HEADER, stranger);
    const sets = await served(app)
      .get(`/api/teams/${team.teamId.value}/memory-sets`)
      .set(TEST_USER_HEADER, stranger);

    expect(read.status).toBe(404);
    expect(sets.status).toBe(404);
  });
});

describe('a deleted team', () => {
  it('deletes its memory sets, so none of its memories stands after', async () => {
    const gone = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `gone-${randomUUID().slice(0, 8)}`,
    );
    await seedMemory(db, {
      workspaceId: gone.workspaceId.value,
      teamId: gone.teamId.value,
      name: 'rebase',
      body: 'Rebase before merging.',
    });
    const sets = () =>
      db
        .select({ id: schema.memorySet.id })
        .from(schema.memorySet)
        .where(eq(schema.memorySet.teamId, gone.teamId.value));
    const standing = () =>
      db
        .select({ id: schema.memoryRevision.id })
        .from(schema.memoryRevision)
        .where(
          and(
            eq(schema.memoryRevision.teamId, gone.teamId.value),
            isNull(schema.memoryRevision.stoodUntil),
          ),
        );

    const deleted: TeamDeletedIntegrationEvent = {
      kind: TEAM_DELETED,
      workspaceId: gone.workspaceId.value,
      teamId: gone.teamId.value,
      key: 'gone',
    };
    await app.get(EventOutbox).record([deleted]);

    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);
      return (await sets()).length === 0 && (await standing()).length === 0;
    });
    expect(await listing()).not.toHaveLength(0);
  });
});
