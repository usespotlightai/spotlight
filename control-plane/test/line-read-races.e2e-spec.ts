import { randomUUID } from 'node:crypto';

import { LinesKeepChangingError } from '@lines/application/errors/lines-keep-changing.error';
import { LINES_CONTENT_HASH } from '@lines/application/ports/content-hash.port';
import type { ContentHashPort } from '@lines/application/ports/content-hash.port';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DrizzleLineResources } from '@lines/infrastructure/persistence/drizzle/readers/line-resources.reader';
import { DrizzleLineReader } from '@lines/infrastructure/persistence/drizzle/readers/line.reader';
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
import { and, eq, inArray } from 'drizzle-orm';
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

const [, REPLACED] = DELIVERY.stations;

const replacing = (key: string): string =>
  key === REPLACED.key ? 'another-station' : key;

// The second station is gone, and another one is in its place.
const WITH_ANOTHER_STATION = {
  ...DELIVERY,
  stations: DELIVERY.stations.map((each) => ({
    ...each,
    key: replacing(each.key),
    passesTo: each.passesTo.map(replacing),
  })),
  reactions: DELIVERY.reactions.map((each) => ({
    ...each,
    to: replacing(each.to),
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

const PARTS = [
  'stations',
  'routes',
  'tools',
  'skills',
  'reactions',
  'repositories',
] as const;

// Something else happens in the first read, when the parts of all kinds but one are read.
class MetBeforeTheLastParts extends DrizzleContext {
  constructor(
    db: DrizzleDatabase,
    private readonly last: number,
    private readonly happens: () => Promise<unknown>,
  ) {
    super(db);
  }

  #reads = 0;
  kinds = 0;

  get reads(): number {
    return this.#reads;
  }

  override async concurrently<T extends readonly unknown[]>(
    ...loads: { readonly [K in keyof T]: () => Promise<T[K]> }
  ): Promise<T> {
    this.#reads += 1;

    if (this.#reads > 1) {
      return super.concurrently<T>(...loads);
    }

    this.kinds = loads.length;

    const results: unknown[] = [];

    for (const [at, load] of loads.entries()) {
      results[at] = at === this.last ? null : await load();
    }

    await this.happens();
    results[this.last] = await loads[this.last]();

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return results as unknown as T;
  }
}

// The query, and first of all what happens before it is sent.
const sentAfter = <T extends object>(
  query: T,
  happens: () => Promise<unknown>,
): T =>
  new Proxy(query, {
    get: (target, name) => {
      const found: unknown = Reflect.get(target, name, target);

      if (typeof found !== 'function') {
        return found;
      }

      return (...given: unknown[]): unknown => {
        const call = (): unknown => Reflect.apply(found, target, given);

        if (name === 'then') {
          return happens().then(call);
        }

        const answer = call();

        return typeof answer === 'object' && answer !== null
          ? sentAfter(answer, happens)
          : answer;
      };
    },
  });

// Something happens between the first query and the second, in a transaction or not.
const metAfterTheFirstQuery = (
  db: DrizzleDatabase,
  happens: () => Promise<unknown>,
): DrizzleDatabase => {
  let queries = 0;

  const met = <T extends object>(on: T): T =>
    new Proxy(on, {
      get: (target, name) => {
        const found: unknown = Reflect.get(target, name, target);

        if (typeof found !== 'function') {
          return found;
        }

        if (name === 'transaction') {
          return (
            work: (tx: DrizzleDatabase) => unknown,
            how: unknown,
          ): unknown =>
            Reflect.apply(found, target, [
              (tx: DrizzleDatabase) => work(met(tx)),
              how,
            ]);
        }

        return (...given: unknown[]): unknown => {
          const query: unknown = Reflect.apply(found, target, given);

          if (name !== 'select' || typeof query !== 'object' || !query) {
            return query;
          }

          queries += 1;

          return queries === 2 ? sentAfter(query, happens) : query;
        };
      },
    });

  return met(db);
};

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
    definition: object = CHANGED,
  ): Promise<LineAnswer> => {
    const answer: Answer<LineAnswer> = await served(app)
      .put(`/api/v1/resources/lines/${id}`)
      .set(TEST_USER_HEADER, seat.owner)
      .set('If-Match', `"${version}"`)
      .send({ ...definition, key, role: undefined });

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

  const versionOf = async ({ id }: LineAnswer): Promise<number> => {
    const [found] = await db
      .select({ version: schema.line.version })
      .from(schema.line)
      .where(eq(schema.line.id, id));

    return found.version;
  };

  const viewsIn = (context: DrizzleContext, reported: unknown[] = []) =>
    new DrizzlePublishedLineViews(
      context,
      app.get<ContentHashPort>(LINES_CONTENT_HASH),
      app.get<ClockPort>(CLOCK),
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      { report: (error) => void reported.push(error) },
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

  it('comes back with all the others when each of five lines is saved once, and only the saved ones are read again', async () => {
    const keys = ['one', 'two', 'three', 'four', 'five'];
    const lines: LineAnswer[] = [];

    for (const key of keys) {
      lines.push(await create(key));
    }

    const saves = lines.map((each, at) => async () => {
      await changed(each, each.version, keys[at]);
    });
    // The first is saved in the first read, and with each read of a line the next one is saved.
    const inTurn = new MetWhileReading(db, saves);

    expect(
      (await viewsIn(inTurn).ofTeam(TeamId.of(teamId))).map((each) => each.id),
    ).toEqual(lines.map((each) => each.id));
    expect(inTurn.reads).toBe(2);
  });

  it('is told apart when it is saved in each of its reads, and lists for background jobs go on without it', async () => {
    const kept = await create('kept');
    const line = await create('restless');
    const fiveSaves = () =>
      Array.from({ length: 5 }, () => async () => {
        await changed(line, await versionOf(line), 'restless');
      });
    const reported: unknown[] = [];

    await expect(
      viewsIn(new MetWhileReading(db, fiveSaves())).ofTeam(TeamId.of(teamId)),
    ).rejects.toThrow(new LinesKeepChangingError([line.id]));
    await expect(
      new DrizzleLineResources(new MetWhileReading(db, fiveSaves())).withId(
        LineId.of(line.id),
      ),
    ).rejects.toThrow(new LinesKeepChangingError([line.id]));

    const all = (
      await viewsIn(new MetWhileReading(db, fiveSaves()), reported).all()
    ).map((each) => each.id);

    expect(all).toContain(kept.id);
    expect(all).not.toContain(line.id);
    expect(reported).toEqual([new LinesKeepChangingError([line.id])]);
  });

  it('is shown to its team as it was before it was saved, with the parts it had then', async () => {
    const line = await create('delivery');
    const reader = (over: DrizzleDatabase) =>
      new DrizzleLineReader(over).ofTeam(TeamId.of(teamId));
    const before = await reader(db);
    let saves = 0;

    const met = await reader(
      metAfterTheFirstQuery(db, async () => {
        saves += 1;
        await changed(line, line.version, 'delivery');
      }),
    );

    expect(saves).toBe(1);
    expect(met).toEqual(before);
    expect(await reader(db)).not.toEqual(before);
  });

  it('names the next stations in the order of the line, however they were stored', async () => {
    const line = await create('delivery');
    const read = () => new DrizzleLineReader(db).ofTeam(TeamId.of(teamId));
    const [{ stations }] = await read();
    const placeOf = new Map(stations.map((each) => [each.id, each.position]));

    for (const direction of [1, -1]) {
      const routes = stations.flatMap((each) =>
        each.passesTo.map((to) => ({ stationId: each.id, toStationId: to })),
      );
      const stored = [...routes].sort(
        (one, other) =>
          direction *
          ((placeOf.get(one.toStationId) ?? 0) -
            (placeOf.get(other.toStationId) ?? 0)),
      );

      await db.delete(schema.stationRoute).where(
        inArray(
          schema.stationRoute.stationId,
          stations.map((each) => each.id),
        ),
      );
      await db.insert(schema.stationRoute).values(stored);

      const [again] = await read();

      expect(again.id).toBe(line.id);
      expect(again.stations.some((each) => each.passesTo.length > 1)).toBe(
        true,
      );

      for (const each of again.stations) {
        const places = each.passesTo.map((to) => placeOf.get(to) ?? 0);

        expect(places).toEqual([...places].sort((one, other) => one - other));
      }
    }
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

  it.each(PARTS.map((kind, at) => [kind, at] as const))(
    'is read again when it is saved just before its %s are read, and is gone when it is deleted then',
    async (_, at) => {
      const line = await create('late');
      const saved: LineAnswer[] = [];
      const saving = new MetBeforeTheLastParts(db, at, async () =>
        saved.push(await changed(line, line.version, 'late')),
      );
      const read = await new DrizzleLineResources(saving).withId(
        LineId.of(line.id),
      );

      expect(read?.version).toBe(saved[0].version);
      expect(read?.definition).toEqual(saved[0].definition);
      expect(saving.reads).toBe(2);
      expect(saving.kinds).toBe(PARTS.length);

      const deleting = new MetBeforeTheLastParts(db, at, () =>
        deleted(saved[0]),
      );

      expect(await viewsIn(deleting).withId(LineId.of(line.id))).toBeNull();
      expect(deleting.reads).toBe(1);
    },
  );

  it('is no longer found by a station that is removed from it meanwhile', async () => {
    const line = await create('replaced');
    const [removed] = await db
      .select({ id: schema.station.id })
      .from(schema.station)
      .where(
        and(
          eq(schema.station.lineId, line.id),
          eq(schema.station.key, REPLACED.key),
        ),
      );
    const at = StationId.of(removed.id);
    const context = new MetWhileReading(db, [
      () => changed(line, line.version, 'replaced', WITH_ANOTHER_STATION),
    ]);

    expect((await viewsIn(new DrizzleContext(db)).atStation(at))?.id).toBe(
      line.id,
    );
    expect(await viewsIn(context).atStation(at)).toBeNull();
    expect(context.reads).toBe(1);
  });

  it('is read once when nothing changes it', async () => {
    const line = await create('calm');
    const context = new MetWhileReading(db, []);

    await viewsIn(context).withId(LineId.of(line.id));

    expect(context.reads).toBe(1);
  });
});
