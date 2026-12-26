import { randomUUID } from 'node:crypto';

import { LINES_CONTENT_HASH } from '@lines/application/ports/content-hash.port';
import type { ContentHashPort } from '@lines/application/ports/content-hash.port';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DrizzleLineResources } from '@lines/infrastructure/persistence/drizzle/readers/line-resources.reader';
import { DrizzlePublishedLineViews } from '@lines/infrastructure/persistence/drizzle/readers/published-line-views.reader';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { definitionOf } from './support/line-definition';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const DELIVERY = definitionOf(BUILT_IN_LINES[0]);

const CHANGED = {
  ...DELIVERY,
  name: 'Delivery, again',
  repositories: [{ name: 'acme/changed' }],
  stations: DELIVERY.stations.map((each) => ({
    ...each,
    name: `${each.name} again`,
  })),
};

interface LineAnswer {
  readonly id: string;
  readonly version: number;
  readonly definition: unknown;
}

// Something else happens each time that a line's row is read and its parts are not yet.
class MetWhileReading extends DrizzleContext {
  constructor(
    db: DrizzleDatabase,
    private readonly happens: readonly (() => Promise<unknown>)[],
  ) {
    super(db);
  }

  #reads = 0;

  get reads(): number {
    return this.#reads;
  }

  override async concurrently<T extends readonly unknown[]>(
    ...loads: { readonly [K in keyof T]: () => Promise<T[K]> }
  ): Promise<T> {
    this.#reads += 1;

    for (const happens of this.happens.slice(this.#reads - 1, this.#reads)) {
      await happens();
    }

    return super.concurrently<T>(...loads);
  }
}

describe('a line read while it is saved or deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let teamId: string;

  const create = async (key: string): Promise<LineAnswer> => {
    const made: Answer<LineAnswer> = await served(app)
      .post(`/api/v1/resources/teams/${teamId}/lines`)
      .set(TEST_USER_HEADER, seat.owner)
      .set('Idempotency-Key', randomUUID())
      .send({
        ...DELIVERY,
        key,
        role: undefined,
        repositories: [{ name: 'acme/first' }],
      });

    expect(made.status).toBe(201);

    return made.body;
  };

  const changed = async (
    { id }: LineAnswer,
    version: number,
    key: string,
  ): Promise<LineAnswer> => {
    const answer: Answer<LineAnswer> = await served(app)
      .put(`/api/v1/resources/lines/${id}`)
      .set(TEST_USER_HEADER, seat.owner)
      .set('If-Match', `"${version}"`)
      .send({ ...CHANGED, key, role: undefined });

    expect(answer.status).toBe(200);

    return answer.body;
  };

  const deleted = async ({ id, version }: LineAnswer): Promise<void> => {
    const answer: Answer<LineAnswer> = await served(app)
      .delete(`/api/v1/resources/lines/${id}`)
      .set(TEST_USER_HEADER, seat.owner)
      .set('If-Match', `"${version}"`);

    expect(answer.status).toBe(204);
  };

  const viewsIn = (context: DrizzleContext) =>
    new DrizzlePublishedLineViews(
      context,
      app.get<ContentHashPort>(LINES_CONTENT_HASH),
      app.get<ClockPort>(CLOCK),
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      { report: () => {} },
    );

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    teamId = `reads-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, teamId);
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(eq(schema.idempotentCreate.scope, `person:${seat.owner}`));
    await seat.unseat();
  });

  it('is gone when it is deleted meanwhile, also to a reader in a transaction', async () => {
    const line = await create('gone');
    const station = StationId.of(
      (
        await db
          .select({ id: schema.station.id })
          .from(schema.station)
          .where(eq(schema.station.lineId, line.id))
      )[0].id,
    );
    const context = new MetWhileReading(db, [() => deleted(line)]);

    expect(
      await context.inTransaction(() => viewsIn(context).atStation(station)),
    ).toBeNull();
  });

  it('leaves the other lines of the team to read', async () => {
    const kept = await create('kept');
    const line = await create('gone');
    const context = new MetWhileReading(db, [() => deleted(line)]);
    const views = await viewsIn(context).ofTeam(TeamId.of(teamId));

    expect(views.map((each) => each.id)).toEqual([kept.id]);
  });

  it('has the parts of the version it is read at', async () => {
    const line = await create('changed');
    const saved: LineAnswer[] = [];
    const context = new MetWhileReading(db, [
      async () => saved.push(await changed(line, line.version, 'changed')),
    ]);
    const read = await new DrizzleLineResources(context).withId(
      LineId.of(line.id),
    );

    expect(read?.version).toBe(saved[0].version);
    expect(read?.definition).toEqual(saved[0].definition);
    expect(context.reads).toBe(2);
  });

  it('is read once when nothing changes it', async () => {
    const line = await create('calm');
    const context = new MetWhileReading(db, []);

    await viewsIn(context).withId(LineId.of(line.id));

    expect(context.reads).toBe(1);
  });
});
