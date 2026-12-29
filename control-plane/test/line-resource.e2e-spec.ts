import { randomUUID } from 'node:crypto';

import {
  LINES_CONTENT_HASH,
  type ContentHashPort,
} from '@lines/application/ports/content-hash.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import {
  PUBLISHED_LINE_VIEWS,
  type PublishedLineViewsPort,
} from '@lines/application/ports/published-line-views.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { LineRoleTakenError } from '@lines/domain/exceptions/line-role-taken.error';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DrizzlePublishedLineViews } from '@lines/infrastructure/persistence/drizzle/readers/published-line-views.reader';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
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
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { definitionOf } from './support/line-definition';
import {
  conformsAsResource,
  type ResourceFixture,
} from './support/resource-conformance';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const DELIVERY = definitionOf(BUILT_IN_LINES[0]);

type Fields = Readonly<Record<string, unknown>>;

interface LineAnswer {
  readonly id: string;
  readonly version: number;
  readonly address: string;
  readonly definition: Fields & { readonly stations: readonly Fields[] };
  readonly errors: readonly unknown[];
  readonly warnings: readonly unknown[];
}

interface Listed {
  readonly items: readonly LineAnswer[];
}

const JUDGE = {
  claims: ['The change touches only what the task requests.'],
  passThreshold: 1,
};

const ALERTS = [
  { measure: 'sent_back_rate', risesBy: 0.2, over: 20 },
  { measure: 'cost_per_run', above: 5, over: 10 },
  { measure: 'accepted_rate', fallsBy: 0.1, over: 20 },
  { measure: 'merged_rate', below: 0.4, over: 20 },
];

const judged = (
  judge: object | undefined,
  alerts: readonly object[],
  at = 1,
) => ({
  ...DELIVERY,
  stations: DELIVERY.stations.map((each, place) =>
    place === at ? { ...each, ...(judge ? { judge } : {}), alerts } : each,
  ),
});

const seated = async (
  app: INestApplication,
): Promise<ResourceFixture & { readonly workspaceId: string }> => {
  const db = app.get<DrizzleDatabase>(DRIZZLE);
  const workspaceId = `lines-${randomUUID().slice(0, 8)}`;
  const seat = await seatTeam(db, workspaceId);

  return {
    workspaceId,
    admin: seat.owner,
    viewer: seat.member,
    collection: `/api/v1/resources/teams/${workspaceId}/lines`,
    item: (id) => `/api/v1/resources/lines/${id}`,
    importing: (address) =>
      `/api/v1/resources/workspaces/${workspaceId}/lines/import?address=${encodeURIComponent(address)}`,
    listing: (workspaceId) =>
      `/api/v1/resources/workspaces/${workspaceId}/lines`,
    workspaceOf: () => workspaceId,
    address: `team/${DELIVERY.key}`,
    valid: judged(JUDGE, ALERTS),
    changed: {
      ...judged({ ...JUDGE, passThreshold: 0.5 }, [...ALERTS].reverse()),
      name: 'Delivery, again',
    },
    changedAgain: { ...judged(undefined, []), name: 'Delivery, once more' },
    invalid: {
      body: judged({ ...JUDGE, passThreshold: 1.5 }, ALERTS),
      path: 'stations[1].judge.passThreshold',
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

conformsAsResource({ kind: 'line', open: seated });

describe('a line, created through the resource API (e2e)', () => {
  let app: INestApplication;
  let fixture: Awaited<ReturnType<typeof seated>>;

  const create = async (body: object): Promise<Answer<LineAnswer>> =>
    served(app)
      .post(fixture.collection)
      .set(TEST_USER_HEADER, fixture.admin)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const change = async (
    id: string,
    version: number,
    body: object,
  ): Promise<Answer<LineAnswer>> =>
    served(app)
      .put(fixture.item(id))
      .set(TEST_USER_HEADER, fixture.admin)
      .set('If-Match', `"${version}"`)
      .send(body);

  const remove = async (
    id: string,
    version: number,
  ): Promise<Answer<LineAnswer>> =>
    served(app)
      .delete(fixture.item(id))
      .set(TEST_USER_HEADER, fixture.admin)
      .set('If-Match', `"${version}"`);

  const read = async (
    id: string,
    by = fixture.admin,
  ): Promise<Answer<LineAnswer>> =>
    served(app).get(fixture.item(id)).set(TEST_USER_HEADER, by);

  const listing = async (workspaceId: string): Promise<Answer<Listed>> =>
    served(app)
      .get(fixture.listing(workspaceId))
      .set(TEST_USER_HEADER, fixture.viewer);

  const createAt = async (
    teamId: string,
    body: object,
  ): Promise<Answer<LineAnswer>> =>
    served(app)
      .post(`/api/v1/resources/teams/${teamId}/lines`)
      .set(TEST_USER_HEADER, fixture.admin)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const addTeam = async (
    workspaceId: string,
  ): Promise<Answer<{ readonly id: string }>> =>
    served(app)
      .post(`/api/v1/resources/workspaces/${workspaceId}/teams`)
      .set(TEST_USER_HEADER, fixture.admin)
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'alpha', name: 'Alpha' });

  const putTaskAt = async (lineId: string, key: string) => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    // A task stands at a work station, projected from the line's event: wait for it.
    // The deliveries of the lines before it come first, so on a busy machine it takes a while.
    const station = await eventually(
      async () =>
        firstOf(
          await db
            .select({
              id: schema.workStation.stationId,
              workspaceId: schema.workStation.workspaceId,
            })
            .from(schema.workStation)
            .where(
              and(
                eq(schema.workStation.lineId, lineId),
                eq(schema.workStation.key, key),
              ),
            ),
        ),
      45_000,
    );

    await db.insert(schema.task).values({
      id: randomUUID(),
      branch: `feat/test-${randomUUID()}`,
      openedFrom: 'person',
      workspaceId: station.workspaceId,
      stationId: station.id,
      title: 'Wait here',
    });
  };

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    fixture = await seated(app);
  });

  afterEach(async () => {
    await fixture.close();
  });

  it('reads back as it is now, with every optional field filled in', async () => {
    const made = await create(DELIVERY);
    const [station] = made.body.definition.stations;

    expect(made.body).toMatchObject({
      key: DELIVERY.key,
      definition: { key: DELIVERY.key, name: DELIVERY.name, warmSandboxes: 0 },
    });
    expect(Object.keys(station).sort()).toEqual(
      expect.arrayContaining([
        'color',
        'decisions',
        'memories',
        'diffs',
        'ends',
        'key',
        'kind',
        'name',
        'passesTo',
        'skills',
        'tools',
      ]),
    );
  });

  it('stores a prompt exactly as written, so applying it again reads back the same', async () => {
    const written = {
      ...DELIVERY,
      stations: DELIVERY.stations.map((each, at) =>
        at === 1 ? { ...each, prompt: 'Implement the task.\n' } : each,
      ),
    };
    const made = await create(written);
    const readBack = await read(made.body.id);
    const again = await change(made.body.id, made.body.version, written);

    expect(made.status).toBe(201);
    expect(readBack.body.definition.stations[1].prompt).toBe(
      'Implement the task.\n',
    );
    expect(again.status).toBe(200);
    expect(again.body.definition).toEqual(readBack.body.definition);
  });

  it('keeps a station remembering its runs, and clears it once told to stop', async () => {
    const remembering = (memories: boolean) => ({
      ...DELIVERY,
      stations: DELIVERY.stations.map((each, at) =>
        at === 1 ? { ...each, memories } : each,
      ),
    });
    const made = await create(remembering(true));
    const stopped = await change(
      made.body.id,
      made.body.version,
      remembering(false),
    );

    expect(made.status).toBe(201);
    expect(made.body.definition.stations[1].memories).toBe(true);
    expect(made.body.definition.stations[0].memories).toBe(false);
    expect(stopped.status).toBe(200);
    expect(stopped.body.definition.stations[1].memories).toBe(false);
  });

  it('stores a station’s judge and its alerts as written, in their order, and clears them once left out', async () => {
    const made = await create(judged(JUDGE, ALERTS));
    const again = await change(
      made.body.id,
      made.body.version,
      judged(JUDGE, ALERTS),
    );
    const cleared = await change(
      made.body.id,
      again.body.version,
      judged(undefined, []),
    );

    expect(made.status).toBe(201);
    expect(made.body.definition.stations[1].judge).toEqual(JUDGE);
    expect(made.body.definition.stations[1].alerts).toEqual(ALERTS);
    expect(made.body.definition.stations[0]).not.toHaveProperty('judge');
    expect(made.body.definition.stations[0].alerts).toEqual([]);
    expect(again.status).toBe(200);
    expect(again.body.definition).toEqual(made.body.definition);
    expect(cleared.status).toBe(200);
    expect(cleared.body.definition.stations[1]).not.toHaveProperty('judge');
    expect(cleared.body.definition.stations[1].alerts).toEqual([]);
  });

  it('rejects a wrong alert at its field, an alert repeating one before it, and a judge or alerts where nothing runs', async () => {
    const wrongAlert = await create(
      judged(JUDGE, [
        ALERTS[0],
        { measure: 'merged_rate', below: 1.5, over: 20 },
      ]),
    );
    const neither = await create(
      judged(JUDGE, [{ measure: 'failed_rate', over: 5 }]),
    );
    const several = await create(
      judged(JUDGE, [
        ALERTS[0],
        { measure: 'cost_per_run', risesBy: 1, below: 5, over: 10 },
      ]),
    );
    const twice = await create(
      judged(JUDGE, [
        ALERTS[1],
        ALERTS[0],
        { measure: 'cost_per_run', above: 9, over: 5 },
      ]),
    );
    const atBacklog = await create(judged(JUDGE, [], 0));
    const atCompleted = await create(
      judged(undefined, ALERTS, DELIVERY.stations.length - 1),
    );

    for (const [rejected, path] of [
      [wrongAlert, 'stations[1].alerts[1].below'],
      [neither, 'stations[1].alerts[0]'],
      [several, 'stations[1].alerts[1]'],
      [twice, 'stations[1].alerts[2]'],
      [atBacklog, 'stations[0].judge'],
      [atCompleted, `stations[${DELIVERY.stations.length - 1}].alerts`],
    ] as const) {
      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it('stores a judge of checkable claims and the pass threshold of claims a run must meet', async () => {
    const claims = [
      'The change adds a test that fails without it.',
      'The change touches only the files the task names.',
    ];
    const alone = await create(judged({ claims, passThreshold: 0.5 }, []));
    const all = await change(
      alone.body.id,
      alone.body.version,
      judged({ ...JUDGE, claims, passThreshold: 1 }, []),
    );

    expect(alone.status).toBe(201);
    expect(alone.body.definition.stations[1].judge).toEqual({
      claims,
      passThreshold: 0.5,
    });
    expect(all.status).toBe(200);
    expect(all.body.definition.stations[1].judge).toEqual({
      ...JUDGE,
      claims,
      passThreshold: 1,
    });
  });

  it('rejects a judge without claims, with too many or too long claims, or with a pass threshold out of bounds', async () => {
    const claims = ['The change adds a test.'];
    const neither = await create(judged({}, []));
    const none = await create(judged({ claims: [] }, []));
    const tooMany = await create(
      judged(
        {
          claims: Array.from({ length: 21 }, (_, at) => `Claim ${at}.`),
        },
        [],
      ),
    );
    const tooLong = await create(judged({ claims: ['x'.repeat(501)] }, []));
    const blank = await create(judged({ claims: ['  '] }, []));
    const badThreshold = await create(
      judged({ claims, passThreshold: 1.5 }, []),
    );

    const zeroThreshold = await create(
      judged({ claims, passThreshold: 0 }, []),
    );

    for (const [rejected, path] of [
      [neither, 'stations[1].judge.claims'],
      [none, 'stations[1].judge.claims'],
      [tooMany, 'stations[1].judge.claims'],
      [tooLong, 'stations[1].judge.claims'],
      [blank, 'stations[1].judge.claims'],
      [badThreshold, 'stations[1].judge.passThreshold'],
      [zeroThreshold, 'stations[1].judge.passThreshold'],
    ] as const) {
      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it('stores the threshold a planned change is checked against, filling in what it leaves out, and clears it once left out', async () => {
    const made = await create({
      ...DELIVERY,
      replayCheck: { maxRegressions: 1, currency: 'eur' },
    });
    const cleared = await change(made.body.id, made.body.version, DELIVERY);

    expect(made.status).toBe(201);
    expect(made.body.definition.replayCheck).toEqual({
      maxRegressions: 1,
      currency: 'EUR',
      minGain: 0.05,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.definition).not.toHaveProperty('replayCheck');
  });

  it('rejects a threshold setting at its field', async () => {
    for (const [replayCheck, path] of [
      [{ maxRegressions: -1 }, 'replayCheck.maxRegressions'],
      [{ ceiling: 0 }, 'replayCheck.ceiling'],
      [{ currency: 'dollars' }, 'replayCheck.currency'],
      [{ minGain: 0 }, 'replayCheck.minGain'],
      [{ minGain: 1.5 }, 'replayCheck.minGain'],
    ] as const) {
      const rejected = await create({ ...DELIVERY, replayCheck });

      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it('stores how many warm sandboxes a line keeps, 0 where it names none', async () => {
    const plain = await create(DELIVERY);
    const unset = await read(plain.body.id);
    const made = await change(plain.body.id, plain.body.version, {
      ...DELIVERY,
      warmSandboxes: 3,
    });
    const readBack = await read(made.body.id);
    const changed = await change(made.body.id, made.body.version, {
      ...DELIVERY,
      warmSandboxes: 5,
    });
    const cleared = await change(
      changed.body.id,
      changed.body.version,
      DELIVERY,
    );
    const fresh = await create({
      ...DELIVERY,
      key: 'warm',
      role: undefined,
      warmSandboxes: 2,
    });

    expect(plain.status).toBe(201);
    expect(plain.body.definition.warmSandboxes).toBe(0);
    expect(unset.body.definition.warmSandboxes).toBe(0);
    expect(made.status).toBe(200);
    expect(fresh.status).toBe(201);
    expect(fresh.body.definition.warmSandboxes).toBe(2);
    expect(readBack.body.definition.warmSandboxes).toBe(3);
    expect(changed.body.definition.warmSandboxes).toBe(5);
    expect(cleared.body.definition.warmSandboxes).toBe(0);
  });

  it('warns of a store that no runner pool or trust in the workspace keeps, and not of a line that names none', async () => {
    const named = await create({
      ...DELIVERY,
      workingCopies: { store: 'pando-eu' },
    });
    const readBack = await read(named.body.id);
    const plain = await create({ ...DELIVERY, key: 'plain', role: undefined });

    expect(named.status).toBe(201);
    expect(readBack.body.definition.workingCopies).toEqual({
      store: 'pando-eu',
    });
    expect(readBack.body.warnings).toEqual([
      expect.objectContaining({
        path: 'workingCopies.store',
        severity: 'warning',
      }),
    ]);
    expect(plain.body.warnings).toEqual([]);
  });

  it('rejects warm sandboxes outside 0 to 5 at its field', async () => {
    for (const warmSandboxes of [6, -1]) {
      const rejected = await create({ ...DELIVERY, warmSandboxes });

      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([
        expect.objectContaining({ path: 'warmSandboxes' }),
      ]);
    }
  });

  it('rejects a station’s harness, model or name at its field', async () => {
    for (const [setting, path] of [
      [{ harness: 'h'.repeat(61) }, 'stations[1].harness'],
      [{ model: 'm'.repeat(61) }, 'stations[1].model'],
      [{ name: '   ' }, 'stations[1].name'],
    ] as const) {
      const rejected = await create({
        ...DELIVERY,
        stations: DELIVERY.stations.map((each, place) =>
          place === 1 ? { ...each, ...setting } : each,
        ),
      });

      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it('searches every line by default, stores the search policy it is given, and resolves it for each work station on the team’s lines', async () => {
    const plain = await create(DELIVERY);
    const made = await change(plain.body.id, plain.body.version, {
      ...DELIVERY,
      search: {
        monthlyCeiling: 120,
        currency: 'eur',
        period: '36h',
        cooldown: '1d',
        keep: ['model'],
      },
      stations: DELIVERY.stations.map((each, place) =>
        place === 1
          ? {
              ...each,
              search: {
                enabled: false,
                ceiling: 30,
                agent: { harness: 'claude-code', effort: 'high' },
                iterations: 4,
                objective: 'cost',
              },
            }
          : each,
      ),
    });
    const teamId = fixture.collection.split('/')[5];
    const listed = await served(app)
      .get(`/api/teams/${teamId}/lines`)
      .set(TEST_USER_HEADER, fixture.admin);
    const line = bodyOf<
      {
        id: string;
        search: unknown;
        stations: { search: unknown }[];
      }[]
    >(listed).find((each) => each.id === made.body.id);

    expect(plain.status).toBe(201);
    expect(plain.body.definition).not.toHaveProperty('search');
    expect(made.status).toBe(200);
    expect(made.body.definition.search).toEqual({
      enabled: true,
      monthlyCeiling: 120,
      currency: 'EUR',
      period: '36h',
      onAlert: true,
      cooldown: '1d',
      requestsPerDay: 3,
      catastropheMargin: 0.25,
      gateTasks: 6,
      gateWaitDays: 21,
      keep: ['model'],
    });
    expect(made.body.definition.stations[1].search).toEqual({
      enabled: false,
      ceiling: 30,
      agent: { harness: 'claude-code', effort: 'high' },
      iterations: 4,
      objective: 'cost',
    });
    expect(made.body.definition.stations[0]).not.toHaveProperty('search');
    expect(line?.search).toEqual({
      enabled: true,
      monthlyCeiling: 120,
      canaryMonthlyCeiling: null,
      currency: 'EUR',
      ceiling: null,
      period: '36h',
      onAlert: true,
      cooldown: '1d',
      requestsPerDay: 3,
      catastropheMargin: 0.25,
      gateTasks: 6,
      gateWaitDays: 21,
      keep: ['model'],
    });
    expect(line?.stations[0]?.search).toBeNull();
    expect(line?.stations[1]?.search).toEqual({
      enabled: false,
      monthlyCeiling: 120,
      canaryMonthlyCeiling: null,
      currency: 'EUR',
      ceiling: 30,
      period: '36h',
      onAlert: true,
      cooldown: '1d',
      requestsPerDay: 3,
      catastropheMargin: 0.25,
      gateTasks: 6,
      gateWaitDays: 21,
      keep: ['model'],
      agent: { harness: 'claude-code', model: null, effort: 'high' },
      iterations: 4,
      repeats: null,
      objective: 'cost',
    });
  });

  it('stores a written-out search block whole, so it reads back as written, leaving out the ceilings Spotlight sizes (DOP-14)', async () => {
    const made = await create({ ...DELIVERY, search: {} });

    expect(made.status).toBe(201);
    expect(made.body.definition.search).toEqual({
      enabled: true,
      currency: 'USD',
      period: '7d',
      onAlert: true,
      cooldown: '3d',
      requestsPerDay: 3,
      catastropheMargin: 0.25,
      gateTasks: 6,
      gateWaitDays: 21,
    });
  });

  it('rejects a monthly ceiling lowered below a station’s ceiling in the same change', async () => {
    const withCeiling = (monthlyCeiling: number) => ({
      ...DELIVERY,
      search: { monthlyCeiling },
      stations: DELIVERY.stations.map((each, place) =>
        place === 1 ? { ...each, search: { ceiling: 30 } } : each,
      ),
    });
    const made = await create(withCeiling(50));
    const lowered = await change(
      made.body.id,
      made.body.version,
      withCeiling(20),
    );

    expect(made.status).toBe(201);
    expect(lowered.status).toBe(422);
    expect(lowered.body.errors).toEqual([
      expect.objectContaining({ path: 'stations[1].search.ceiling' }),
    ]);
  });

  it('rejects a search setting at its field', async () => {
    const atStation = (search: object, at = 1) => ({
      ...DELIVERY,
      stations: DELIVERY.stations.map((each, place) =>
        place === at ? { ...each, search } : each,
      ),
    });

    for (const [body, path] of [
      [{ ...DELIVERY, search: { ceiling: 1_001 } }, 'search.ceiling'],
      [
        { ...DELIVERY, search: { monthlyCeiling: 5, ceiling: 6 } },
        'search.ceiling',
      ],
      [{ ...DELIVERY, search: { currency: 'dollars' } }, 'search.currency'],
      [{ ...DELIVERY, search: { period: '30m' } }, 'search.period'],
      [{ ...DELIVERY, search: { cooldown: 'weekly' } }, 'search.cooldown'],
      [atStation({ iterations: 11 }), 'stations[1].search.iterations'],
      [atStation({ repeats: 6 }), 'stations[1].search.repeats'],
      [atStation({ objective: 'speed' }), 'stations[1].search.objective'],
      [
        atStation({ agent: { harness: 'h'.repeat(61) } }),
        'stations[1].search.agent.harness',
      ],
      [{ ...DELIVERY, search: { period: '2d' } }, 'search.cooldown'],
      [atStation({ ceiling: 1_001 }), 'stations[1].search.ceiling'],
      [atStation({ period: '1d' }), 'stations[1].search.cooldown'],
      [atStation({ enabled: false }, 0), 'stations[0].search'],
    ] as const) {
      const rejected = await create(body);

      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it('files maintenance by itself on a new line whose block leaves file out, while a line made before keeps asking (DOP-1)', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const teamId = fixture.collection.split('/')[5];
    const maintained = {
      ...DELIVERY,
      maintenance: { station: 'implementation' },
    };
    const filing = async (lineId: string) =>
      bodyOf<{ automatic: boolean; searches: boolean }>(
        await served(app)
          .get(`/api/teams/${teamId}/lines/${lineId}/maintenance/patterns`)
          .set(TEST_USER_HEADER, fixture.admin)
          .expect(200),
      );

    const made = await create(maintained);

    expect(made.status).toBe(201);
    expect(made.body.definition.maintenance).toMatchObject({
      file: 'automatic',
    });
    expect(await filing(made.body.id)).toMatchObject({
      automatic: true,
      searches: true,
    });

    await db
      .update(schema.line)
      .set({ maintenanceFileDefault: 'ask' })
      .where(eq(schema.line.id, made.body.id));

    const again = await change(made.body.id, made.body.version, maintained);

    expect(again.status).toBe(200);
    expect(await filing(made.body.id)).toMatchObject({ automatic: false });

    const told = await change(made.body.id, again.body.version, {
      ...DELIVERY,
      maintenance: { station: 'implementation', file: 'automatic' },
    });

    expect(told.status).toBe(200);
    expect(await filing(made.body.id)).toMatchObject({ automatic: true });
  });

  it('maintains every station of a new line with several work stations, with no block or a block that names no station (R11 F13)', async () => {
    const teamId = fixture.collection.split('/')[5];
    const maintenance = async (lineId: string) =>
      bodyOf<{
        enabled: boolean;
        automatic: boolean;
        searches: boolean;
        station: string | null;
        needsStation: boolean;
      }>(
        await served(app)
          .get(`/api/teams/${teamId}/lines/${lineId}/maintenance/patterns`)
          .set(TEST_USER_HEADER, fixture.admin)
          .expect(200),
      );
    const blockless = await create({
      ...DELIVERY,
      key: 'blockless',
      role: undefined,
    });
    const unnamed = await create({
      ...DELIVERY,
      key: 'unnamed',
      role: undefined,
      maintenance: { maxOpen: 3 },
    });

    expect(blockless.status).toBe(201);
    expect(unnamed.status).toBe(201);

    for (const made of [blockless, unnamed]) {
      expect(await maintenance(made.body.id)).toMatchObject({
        enabled: true,
        automatic: true,
        searches: true,
        station: null,
        needsStation: true,
      });
    }
  });

  it('refuses a maintenance station from which no pull request can open, naming it at maintenance.station, and takes one that hands its tasks on with a warning naming Code Review (R7-6)', async () => {
    const triage = DELIVERY.stations.find((each) => each.key === 'triage');
    const refused = await create({
      ...DELIVERY,
      key: 'lab',
      role: undefined,
      stations: DELIVERY.stations.map((each) =>
        each.key === 'triage' ? { ...each, passesTo: [] } : each,
      ),
      maintenance: { station: 'triage' },
    });

    expect(triage).toBeDefined();
    expect(refused.status).toBe(422);
    expect(refused.body.errors).toEqual([
      expect.objectContaining({
        path: 'maintenance.station',
        message:
          "Maintenance station names Triage, which can't open pull requests, nor can any station it hands to.",
      }),
    ]);

    const passing = await create({
      ...DELIVERY,
      key: 'passing',
      role: undefined,
      maintenance: { station: 'implementation' },
    });
    const opening = await change(passing.body.id, passing.body.version, {
      ...DELIVERY,
      key: 'passing',
      role: undefined,
      maintenance: { station: 'code-review' },
    });

    expect(passing.status).toBe(201);
    expect(passing.body.warnings).toEqual([
      {
        path: 'maintenance.station',
        severity: 'warning',
        message:
          "Implementation can't open pull requests; its fixes reach one only through Code Review.",
      },
    ]);
    expect(opening.status).toBe(200);
    expect(opening.body.warnings).toEqual([]);
  });

  it('stores where the line’s Terraform lives, shows it on the team’s lines, and clears it once set to null', async () => {
    const source = {
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
    };
    const made = await create({ ...DELIVERY, source });
    const teamId = fixture.collection.split('/')[5];
    const listed = await served(app)
      .get(`/api/teams/${teamId}/lines`)
      .set(TEST_USER_HEADER, fixture.admin);
    const cleared = await change(made.body.id, made.body.version, {
      ...DELIVERY,
      source: null,
    });

    expect(made.status).toBe(201);
    expect(made.body.definition.source).toEqual(source);
    expect(
      bodyOf<{ id: string; source: unknown }[]>(listed).find(
        (each) => each.id === made.body.id,
      )?.source,
    ).toEqual(source);
    expect(cleared.status).toBe(200);
    expect(cleared.body.definition).not.toHaveProperty('source');
  });

  it('shows on the team’s lines which station ends each line', async () => {
    const made = await create(DELIVERY);
    const teamId = fixture.collection.split('/')[5];
    const listed = await served(app)
      .get(`/api/teams/${teamId}/lines`)
      .set(TEST_USER_HEADER, fixture.admin);
    const line = bodyOf<
      { id: string; stations: { key: string; ends: boolean }[] }[]
    >(listed).find((each) => each.id === made.body.id);

    expect(made.status).toBe(201);
    expect(
      Object.fromEntries(
        (line?.stations ?? []).map((each) => [each.key, each.ends]),
      ),
    ).toEqual(
      Object.fromEntries(
        DELIVERY.stations.map((each) => [each.key, each.ends]),
      ),
    );
    expect(new Set(line?.stations.map((each) => each.ends))).toEqual(
      new Set([true, false]),
    );
  });

  it('rejects a source setting at its field', async () => {
    for (const [source, path] of [
      [{ repository: 'platform', path: 'main.tf' }, 'source.repository'],
      [{ repository: 'acme/platform', path: '../main.tf' }, 'source.path'],
      [{ repository: 'acme/platform', path: 'main.hcl' }, 'source.path'],
    ] as const) {
      const rejected = await create({ ...DELIVERY, source });

      expect(rejected.status).toBe(422);
      expect(rejected.body.errors).toEqual([expect.objectContaining({ path })]);
    }
  });

  it.each(['acme/.git', 'acme/..git', 'acme/...git'])(
    'rejects %s as a repository, which has no name once its ending is gone',
    async (repository) => {
      const working = await create({
        ...DELIVERY,
        repositories: [{ name: repository }],
      });
      const sourced = await create({
        ...DELIVERY,
        key: 'sourced',
        role: undefined,
        source: { repository, path: 'main.tf' },
      });

      // A line that cannot be read back is told and left out.
      await expect(app.get<LinesPort>(LINES).all()).resolves.toBeDefined();
      expect(working.status).toBe(422);
      expect(working.body.errors).toEqual([
        expect.objectContaining({ path: 'repositories[0].name' }),
      ]);
      expect(sourced.status).toBe(422);
      expect(sourced.body.errors).toEqual([
        expect.objectContaining({ path: 'source.repository' }),
      ]);
    },
  );

  it('leaves out and reports a stored line whose repository has no name, and shows it to its team', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const bad = await create({
      ...DELIVERY,
      repositories: [{ name: 'acme/api' }],
    });
    const good = await create({ ...DELIVERY, key: 'good', role: undefined });
    await db
      .update(schema.lineRepository)
      .set({ repository: 'acme/' })
      .where(eq(schema.lineRepository.lineId, bad.body.id));
    const reported: unknown[] = [];
    const views = new DrizzlePublishedLineViews(
      app.get(DrizzleContext),
      app.get<ContentHashPort>(LINES_CONTENT_HASH),
      app.get<ClockPort>(CLOCK),
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      { report: (_, about) => void reported.push(about) },
    );

    const all = await views.all();
    await views.all();

    const ids = all.map((each) => each.id);
    expect(ids).toContain(good.body.id);
    expect(ids).not.toContain(bad.body.id);
    // It is there all the same, unlike a line that is gone.
    const stored = await views.stored(
      [bad.body.id, good.body.id, 'line_gone'].map((id) => LineId.of(id)),
    );
    expect(new Set(stored.map((each) => each.id.value))).toEqual(
      new Set([bad.body.id, good.body.id]),
    );
    expect(reported).toEqual([
      {
        source: 'Stored lines',
        workspaceId: fixture.workspaceId,
        teamId: fixture.workspaceId,
      },
    ]);
    await expect(views.withId(LineId.of(bad.body.id))).rejects.toThrow(
      InvalidRepositoryError,
    );
    await expect(views.withId(LineId.of(good.body.id))).resolves.not.toBeNull();

    const board = await served(app)
      .get(`/api/teams/${fixture.workspaceId}/lines`)
      .set(TEST_USER_HEADER, fixture.viewer);

    expect(board.status).toBe(200);
    expect(board.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: bad.body.id,
          repositories: [expect.objectContaining({ fullName: 'acme/' })],
        }),
        expect.objectContaining({ id: good.body.id }),
      ]),
    );
  });

  // The primary key also gives this order, so without the ORDER BY this fails only while the database reads the rows as they were written.
  it('hands out the repositories of a line by name, whatever order they were written in', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const names = ['acme/api', 'acme/docs', 'acme/web'];
    const made = await create({ ...DELIVERY, repositories: [] });
    const lineId = made.body.id;

    for (const repository of [...names].reverse()) {
      await db.insert(schema.lineRepository).values({ lineId, repository });
    }

    const view = await app
      .get<PublishedLineViewsPort>(PUBLISHED_LINE_VIEWS)
      .withId(LineId.of(lineId));

    expect(view?.repositories.map((each) => each.repository)).toEqual(names);
  });

  it('hands out where a station passes to by the position of those stations, whatever order it was written in', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const targets = ['spec', 'implementation', 'code-review'];
    const made = await create({
      ...DELIVERY,
      stations: DELIVERY.stations.map((each) =>
        each.key === 'triage' ? { ...each, passesTo: targets } : each,
      ),
    });
    const lineId = made.body.id;
    const stations = await db
      .select({
        id: schema.station.id,
        key: schema.station.key,
        position: schema.station.position,
      })
      .from(schema.station)
      .where(eq(schema.station.lineId, lineId))
      .orderBy(schema.station.id);
    const triage = present(stations.find((each) => each.key === 'triage'));
    const passedTo = stations.filter((each) => targets.includes(each.key));
    const lastPosition = Math.max(...passedTo.map((each) => each.position));

    // Neither the order of the rows nor that of their ids is the one of the positions.
    await db
      .delete(schema.stationRoute)
      .where(eq(schema.stationRoute.stationId, triage.id));

    for (const [at, { id }] of passedTo.entries()) {
      await db
        .update(schema.station)
        .set({ position: lastPosition - at })
        .where(eq(schema.station.id, id));
      await db
        .insert(schema.stationRoute)
        .values({ stationId: triage.id, toStationId: id });
    }

    const view = await app
      .get<PublishedLineViewsPort>(PUBLISHED_LINE_VIEWS)
      .withId(LineId.of(lineId));

    expect(
      view?.stations.find((each) => each.id === triage.id)?.passesTo,
    ).toEqual(passedTo.map((each) => each.id).reverse());
  });

  it('lets a line whose stored repository has no name be read, corrected and deleted, and keeps no other line of the team from changing', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const source = { repository: 'acme/platform', path: 'main.tf' };
    const spoiled = async (id: string) => {
      await db
        .update(schema.lineRepository)
        .set({ repository: 'acme/' })
        .where(
          and(
            eq(schema.lineRepository.lineId, id),
            eq(schema.lineRepository.repository, 'acme/api'),
          ),
        );
      await db
        .update(schema.line)
        .set({ source: { ...source, repository: 'acme/' } })
        .where(eq(schema.line.id, id));
    };
    const written = {
      ...DELIVERY,
      source,
      repositories: [{ name: 'acme/api' }, { name: 'acme/web' }],
    };
    const line = await create(written);
    const other = await create({ ...DELIVERY, key: 'other', role: undefined });
    await spoiled(line.body.id);

    const shown = await read(line.body.id);

    expect(shown.status).toBe(200);
    expect(shown.body.definition).toMatchObject({
      source: { ...source, repository: 'acme/' },
      repositories: [{ name: 'acme/web' }, { name: 'acme/' }],
    });
    expect((await listing(fixture.workspaceId)).status).toBe(200);
    expect(
      (
        await change(other.body.id, other.body.version, {
          ...DELIVERY,
          key: 'other',
          role: undefined,
          name: 'Another name',
        })
      ).status,
    ).toBe(200);
    // As it is stored it is refused, never saved without the repository.
    expect(
      (await change(line.body.id, shown.body.version, shown.body.definition))
        .status,
    ).toBe(422);

    const corrected = await change(line.body.id, shown.body.version, written);

    expect(corrected.status).toBe(200);
    expect(corrected.body.definition).toMatchObject({
      source,
      repositories: [{ name: 'acme/api' }, { name: 'acme/web' }],
    });
    await expect(
      app.get<LinesPort>(LINES).find(LineId.of(line.body.id)),
    ).resolves.not.toBeNull();

    await spoiled(line.body.id);

    expect((await remove(line.body.id, corrected.body.version)).status).toBe(
      204,
    );
  });

  it('stores the image and setup each repository names, and reads them back as written', async () => {
    const written = {
      ...DELIVERY,
      repositories: [
        { name: 'acme/web', setup: 'pnpm install\n' },
        { name: 'acme/api', image: 'ghcr.io/acme/app:1', setup: 'npm ci' },
      ],
    };
    const made = await create(written);

    expect(made.status).toBe(201);
    expect(made.body.definition.repositories).toEqual([
      { name: 'acme/api', image: 'ghcr.io/acme/app:1', setup: 'npm ci' },
      { name: 'acme/web', setup: 'pnpm install\n' },
    ]);

    const again = await change(made.body.id, made.body.version, written);

    expect(again.status).toBe(200);
    expect(again.body.definition).toEqual(made.body.definition);
  });

  it('rejects repositories naming different images, and takes a station checking its layers while a repository says no setup', async () => {
    const mixed = await create({
      ...DELIVERY,
      repositories: [
        { name: 'acme/api', image: 'ghcr.io/acme/api:1' },
        { name: 'acme/web', image: 'ghcr.io/acme/web:1' },
      ],
    });
    const detected = await create({
      ...DELIVERY,
      repositories: [
        { name: 'acme/api', setup: 'npm ci' },
        { name: 'acme/web' },
      ],
      stations: DELIVERY.stations.map((each, at) =>
        at === 1 ? { ...each, check: 'npm test', diffs: true } : each,
      ),
    });

    expect(mixed.status).toBe(422);
    expect(mixed.body.errors).toEqual([
      expect.objectContaining({ path: 'repositories' }),
    ]);
    expect(detected.status).toBe(201);
  });

  it('keeps the key it was created with', async () => {
    const made = await create(DELIVERY);
    const moved = await change(made.body.id, made.body.version, {
      ...DELIVERY,
      key: 'shipping',
    });

    expect(moved.status).toBe(422);
    expect(moved.body.errors).toEqual([
      expect.objectContaining({ path: 'key' }),
    ]);
  });

  it('will not be deleted, or drop a station, while a task is at it', async () => {
    const made = await create(DELIVERY);
    const going = DELIVERY.stations[1]?.key;

    await putTaskAt(made.body.id, going);

    const cleared = await change(made.body.id, made.body.version, {
      ...DELIVERY,
      stations: DELIVERY.stations
        .filter((each) => each.key !== going)
        .map((each) => ({
          ...each,
          passesTo: each.passesTo.filter((to) => to !== going),
        })),
      reactions: DELIVERY.reactions.filter((each) => each.to !== going),
    });
    const deleted = await remove(made.body.id, made.body.version);

    for (const rejected of [cleared, deleted]) {
      expect(rejected.status).toBe(409);
      expect(rejected.body).toMatchObject({
        type: 'urn:spotlight:problem:in-use',
        detail: expect.stringContaining('(1)') as unknown,
      });
    }
  }, 90_000);

  it('limits a role to one line per team even past the check before writing', async () => {
    const lines = app.get(DrizzleLineRepository);
    const teamId = fixture.workspaceId;
    const opening = present(BUILT_IN_LINES.find((each) => each.role));
    let next = 0;
    const newLine = (key: string) =>
      Line.create({
        by: changeActorIn(),
        workspaceId: WorkspaceId.of(teamId),
        teamId: TeamId.of(teamId),
        line: { ...opening, key: LineKey.of(key) },
        harness: HarnessId.of('claude-code'),
        newId: () => `${teamId}-${key}-${++next}`,
      });

    await lines.add(newLine('first'));

    await expect(lines.add(newLine('second'))).rejects.toThrow(
      LineRoleTakenError,
    );
  });

  it('lists every line across the workspace’s teams in address order, each as its read answers it', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const workspaceId = fixture.workspaceId;
    const alpha = await addTeam(workspaceId);

    expect(alpha.status).toBe(201);

    try {
      const onTeam = await create(DELIVERY);
      const onAlpha = await createAt(alpha.body.id, DELIVERY);
      const listed = await listing(workspaceId);

      expect(listed.status).toBe(200);
      expect(listed.body).toEqual({ items: [onAlpha.body, onTeam.body] });
      expect(listed.body.items.map((each) => each.address)).toEqual([
        `alpha/${DELIVERY.key}`,
        `team/${DELIVERY.key}`,
      ]);
    } finally {
      await db.delete(schema.line).where(eq(schema.line.teamId, alpha.body.id));
    }
  });

  it('reads several lines across teams at once, each exactly as it reads alone', async () => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const workspaceId = fixture.workspaceId;
    const alpha = await addTeam(workspaceId);

    expect(alpha.status).toBe(201);

    try {
      const definitions = BUILT_IN_LINES.map((each) => definitionOf(each));
      const onTeam = await Promise.all(definitions.map((each) => create(each)));
      const onAlpha = await Promise.all(
        definitions.map((each) =>
          createAt(alpha.body.id, {
            ...each,
            repositories: [{ name: 'acme/api' }, { name: 'acme/web' }],
            stations: each.stations.map((station, at) =>
              at === 0
                ? { ...station, skills: ['grafana', 'runbooks'] }
                : station,
            ),
          }),
        ),
      );

      expect([...onTeam, ...onAlpha].map((each) => each.status)).toEqual(
        [...onTeam, ...onAlpha].map(() => 201),
      );

      const alone = await Promise.all(
        [...onTeam, ...onAlpha].map((each) =>
          read(each.body.id, fixture.viewer),
        ),
      );
      const listed = await listing(workspaceId);

      expect(listed.status).toBe(200);
      expect(listed.body.items).toHaveLength(alone.length);
      expect(
        [...listed.body.items].sort((one, other) =>
          one.id.localeCompare(other.id),
        ),
      ).toEqual(
        alone
          .map((each) => each.body)
          .sort((one, other) => one.id.localeCompare(other.id)),
      );
      expect(
        listed.body.items
          .filter((each) => each.address.startsWith('alpha/'))
          .map((each) => each.definition.repositories),
      ).toEqual(
        definitions.map(() => [{ name: 'acme/api' }, { name: 'acme/web' }]),
      );
    } finally {
      await db.delete(schema.line).where(eq(schema.line.teamId, alpha.body.id));
    }
  });
});
