import { randomUUID } from 'node:crypto';

import {
  MEMORIES,
  type MemoryRepository,
} from '@memory/domain/repositories/memory.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface MemoryBody {
  readonly id: string;
  readonly kind: string;
  readonly body: string;
  readonly source: string;
  readonly status: string;
  readonly scope: string;
  readonly lineId: string | null;
  readonly stationId: string | null;
  readonly repository: string | null;
  readonly paths: readonly string[];
  readonly approvedBy: { readonly id: string; readonly name: string | null };
  readonly supersedes: string | null;
  readonly retirement: {
    readonly reason: string | null;
    readonly supersededBy: string | null;
    readonly by: { readonly id: string } | null;
  } | null;
  readonly superseded?: { readonly id: string } | null;
  readonly successor?: { readonly id: string } | null;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
const LINE = randomUUID();
const STATION = randomUUID();

const memories = () => `/api/teams/${team.teamId.value}/memories`;

const listing = async (query = '', as = team.owner.value) =>
  bodyOf<MemoryBody[]>(
    await served(app).get(`${memories()}${query}`).set(TEST_USER_HEADER, as),
  );

const writing = (body: Record<string, unknown>) =>
  served(app)
    .post(memories())
    .set(TEST_USER_HEADER, team.owner.value)
    .send(body);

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
  it('makes a memory written on the page active at once, as the writer’s own', async () => {
    const written = await writing({
      kind: 'environment',
      body: 'Staging needs a restart after deploys.',
    });

    expect(written.status).toBe(201);
    expect(written.body).toMatchObject({
      kind: 'environment',
      source: 'person',
      status: 'active',
      scope: 'team',
      approvedBy: { id: team.owner.value, name: 'Ada' },
      retirement: null,
    });
    expect((await listing()).map((each) => each.body)).toContain(
      'Staging needs a restart after deploys.',
    );
  });

  it('ties a memory to a station and the paths of its line’s repository', async () => {
    const written = await writing({
      kind: 'rationale',
      body: 'Uploads retry in the request, not from a queue.',
      lineId: LINE,
      stationId: STATION,
      repository: 'acme/api',
      paths: ['src/uploads/retry.ts'],
    });

    expect(written.status).toBe(201);
    expect(written.body).toMatchObject({
      scope: 'station',
      lineId: LINE,
      stationId: STATION,
      repository: 'acme/api',
      paths: ['src/uploads/retry.ts'],
    });
  });

  it('rejects a line, station or repository the team does not have', async () => {
    for (const where of [
      { lineId: randomUUID() },
      { lineId: LINE, stationId: team.stationId.value },
      { repository: 'acme/elsewhere' },
      { kind: 'gossip' },
    ]) {
      const rejected = await writing({
        kind: 'preference',
        body: 'Anything.',
        ...where,
      });

      expect(rejected.status).toBe(422);
    }
  });

  it('narrows the list by kind, line, station, repository and path', async () => {
    const all = await listing();
    const byKind = await listing('?kind=rationale');
    const byLine = await listing(`?lineId=${LINE}`);
    const byStation = await listing(`?stationId=${STATION}`);
    const byRepository = await listing('?repository=acme/api');
    const byPath = await listing('?path=src/uploads');
    const byOtherPath = await listing('?path=docs');

    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(byKind.every((each) => each.kind === 'rationale')).toBe(true);
    expect(byKind.length).toBeGreaterThan(0);
    for (const narrowed of [byLine, byStation, byRepository, byPath]) {
      expect(narrowed.map((each) => each.body)).toEqual([
        'Uploads retry in the request, not from a queue.',
      ]);
    }
    expect(byOtherPath).toEqual([]);
    for (const nothing of ['.', './', '/']) {
      expect(
        (
          await served(app)
            .get(`${memories()}?path=${encodeURIComponent(nothing)}`)
            .set(TEST_USER_HEADER, team.owner.value)
        ).status,
      ).toBe(200);
    }
  });

  it('finds the memories whose text holds each word of a search, in any case', async () => {
    const found = await listing(
      `?search=${encodeURIComponent('UPLOADS queue')}`,
    );

    expect(found.map((each) => each.body)).toEqual([
      'Uploads retry in the request, not from a queue.',
    ]);
    expect(
      await listing(`?search=${encodeURIComponent('uploads nowhere')}`),
    ).toEqual([]);
  });

  it('lists no more memories than a limit asks for, the latest first', async () => {
    const all = await listing();
    const one = await listing('?limit=1');

    expect(all.length).toBeGreaterThan(1);
    expect(one.map((each) => each.id)).toEqual([all[0]?.id]);
    for (const wrong of ['0', '-1', 'many']) {
      expect(
        (
          await served(app)
            .get(`${memories()}?limit=${wrong}`)
            .set(TEST_USER_HEADER, team.owner.value)
        ).status,
      ).toBe(400);
    }
  });

  it('corrects a memory with a new one, retiring the old and linking the two', async () => {
    const old = bodyOf<MemoryBody>(
      await writing({
        kind: 'preference',
        body: 'Name branches after people.',
      }),
    );

    const edited = await served(app)
      .post(`${memories()}/${old.id}/edit`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ kind: 'preference', body: 'Name branches after the ticket.' });

    expect(edited.status).toBe(201);
    const replacement = bodyOf<MemoryBody>(edited);
    expect(replacement.supersedes).toBe(old.id);
    expect(replacement.superseded?.id).toBe(old.id);

    const retired = await eventually(async () => {
      const read = bodyOf<MemoryBody>(
        await served(app)
          .get(`${memories()}/${old.id}`)
          .set(TEST_USER_HEADER, team.owner.value),
      );
      return read.status === 'retired' && read;
    });
    expect(retired.retirement?.supersededBy).toBe(replacement.id);
    expect(retired.successor?.id).toBe(replacement.id);
    expect((await listing('?status=retired')).map((each) => each.id)).toContain(
      old.id,
    );
    expect((await listing()).map((each) => each.id)).not.toContain(old.id);
  });

  it('retires a memory only with a reason, and only once', async () => {
    const memory = bodyOf<MemoryBody>(
      await writing({ kind: 'failure', body: 'The upload test flakes.' }),
    );
    const retire = (reason: string) =>
      served(app)
        .post(`${memories()}/${memory.id}/retire`)
        .set(TEST_USER_HEADER, team.owner.value)
        .send({ reason });

    const unexplained = await retire('   ');
    const explained = await retire('It was fixed in the runner image.');
    const again = await retire('Once more.');

    expect(unexplained.status).toBe(422);
    expect(explained.status).toBe(200);
    expect(bodyOf<MemoryBody>(explained).retirement).toMatchObject({
      reason: 'It was fixed in the runner image.',
      by: { id: team.owner.value },
      supersededBy: null,
    });
    expect(again.status).toBe(409);
    expect((await listing()).map((each) => each.id)).not.toContain(memory.id);
  });

  it('stores one correction when two arrive at once, and rejects a correction of a retired memory', async () => {
    const old = bodyOf<MemoryBody>(
      await writing({ kind: 'preference', body: 'Squash every merge.' }),
    );
    const correcting = (body: string) =>
      served(app)
        .post(`${memories()}/${old.id}/edit`)
        .set(TEST_USER_HEADER, team.owner.value)
        .send({ kind: 'preference', body });

    const answers = await Promise.all([
      correcting('Squash merges into main.'),
      correcting('Rebase merges into main.'),
    ]);
    const later = await correcting('Merge however you like.');

    expect(answers.map((each) => each.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    expect(later.status).toBe(409);
    const active = (await listing()).filter(
      (each) => each.supersedes === old.id,
    );
    expect(active).toHaveLength(1);
  });

  it('stops a retired memory applying to later runs', async () => {
    const memory = bodyOf<MemoryBody>(
      await writing({ kind: 'environment', body: 'CI has no network.' }),
    );
    const runContext = {
      teamId: TeamId.of(team.teamId.value),
      lineId: LineId.of(LINE),
      stationId: StationId.of(STATION),
      repositories: [],
    };
    const repository = app.get<MemoryRepository>(MEMORIES);
    const applying = async () =>
      (await repository.mayApplyAt(runContext))
        .filter((each) => each.appliesAt(runContext, null))
        .map((each) => each.id.value);

    expect(await applying()).toContain(memory.id);

    await served(app)
      .post(`${memories()}/${memory.id}/retire`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ reason: 'CI has network now.' });

    expect(await applying()).not.toContain(memory.id);
  });

  it('knows no memory of another team', async () => {
    const other = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `other-${randomUUID().slice(0, 8)}`,
    );
    const theirs = bodyOf<MemoryBody>(
      await served(app)
        .post(`/api/teams/${other.teamId.value}/memories`)
        .set(TEST_USER_HEADER, other.owner.value)
        .send({ kind: 'preference', body: 'Ours alone.' }),
    );

    const read = await served(app)
      .get(`${memories()}/${theirs.id}`)
      .set(TEST_USER_HEADER, team.owner.value);

    expect(read.status).toBe(404);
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
    const written = await served(app)
      .post(memories())
      .set(TEST_USER_HEADER, stranger)
      .send({ kind: 'preference', body: 'Sneaky.' });

    expect(read.status).toBe(404);
    expect(written.status).toBe(404);
  });
});

describe('a deleted team', () => {
  it('leaves no memory behind, superseded ones included', async () => {
    const gone = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `gone-${randomUUID().slice(0, 8)}`,
    );
    const theirs = `/api/teams/${gone.teamId.value}/memories`;
    const old = bodyOf<MemoryBody>(
      await served(app)
        .post(theirs)
        .set(TEST_USER_HEADER, gone.owner.value)
        .send({ kind: 'preference', body: 'Squash before merging.' }),
    );
    const edited = await served(app)
      .post(`${theirs}/${old.id}/edit`)
      .set(TEST_USER_HEADER, gone.owner.value)
      .send({ kind: 'preference', body: 'Rebase before merging.' });
    expect(edited.status).toBe(201);
    const stored = () =>
      db
        .select({ id: schema.memory.id })
        .from(schema.memory)
        .where(eq(schema.memory.teamId, gone.teamId.value));
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);
      return (await stored()).length === 2;
    });

    const deleted: TeamDeletedIntegrationEvent = {
      kind: TEAM_DELETED,
      workspaceId: gone.workspaceId.value,
      teamId: gone.teamId.value,
      key: 'gone',
    };
    await app.get(EventOutbox).record([deleted]);

    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);
      return (await stored()).length === 0;
    });
    expect(await listing()).not.toHaveLength(0);
  });
});
