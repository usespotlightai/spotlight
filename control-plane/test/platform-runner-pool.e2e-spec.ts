import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SetPlatformPoolCommand } from '@runners/application/commands/platform-pool.commands';
import {
  RUNNER_EGRESS,
  type RunnerEgressPort,
} from '@runners/application/ports/runner-egress.port';
import {
  RUNNER_READINESS,
  type RunnerReadinessPort,
} from '@runners/application/ports/runner-readiness.port';
import { PlatformPools } from '@runners/application/services/platform-pools.service';
import { ProvisionWork } from '@runs/application/services/provision-work.service';
import {
  RUN_SECRET_FETCHES,
  type RunSecretFetchesPort,
} from '@secrets/application/ports/run-secret-fetches.port';
import { fetchedFor } from '@secrets/testing/secrets.fakes.fake-spec';
import {
  TOKEN_ISSUER,
  type TokenIssuer,
} from '@shared-kernel/application/ports/token-issuer.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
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
  vi,
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf, parsedAs } from './support/body';
import { eventually } from './support/eventually';
import { addressOf } from './support/http-server';
import { deleteRunnersOf } from './support/runners';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { recipient } from './support/sealing';
import { seatTeam } from './support/team';

const SECRET = `whsec_${Buffer.from('m'.repeat(32)).toString('base64')}`;

const ADMIN_TOKEN = `admin.${randomUUID()}`;

const OWN_SECRET = `whsec_${Buffer.from('o'.repeat(32)).toString('base64')}`;

interface Provisioned {
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

interface ProvisionCall {
  readonly data: {
    readonly runId: string;
    readonly pool: string;
    readonly workspaceId: string;
    readonly runner: {
      readonly token: string;
      readonly egress: { readonly credential: string } | null;
    };
  };
}

const runIdOf = (call: Provisioned): string =>
  parsedAs<ProvisionCall>(call.body).data.runId;

const listening = async (): Promise<{
  server: Server;
  url: string;
  calls: Provisioned[];
}> => {
  const calls: Provisioned[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      calls.push({ headers: request.headers, body });
      response.statusCode = 202;
      response.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    server,
    url: `http://127.0.0.1:${addressOf(server).port}/runs`,
    calls,
  };
};

// As it starts, an app adds the platform pool to each workspace that has none, and serves without waiting for that. A test that adds a workspace first waits until the app is done, so that only the test decides which app adds the pool.
const openedOnceItsPoolsAreAdded = async (
  options: Parameters<typeof openApp>[1],
): Promise<INestApplication> => {
  const reconcile = vi.spyOn(PlatformPools.prototype, 'reconcile');

  try {
    const opened = await openApp(undefined, options);

    expect(reconcile).toHaveBeenCalledOnce();
    await reconcile.mock.results[0]?.value;

    return opened;
  } finally {
    reconcile.mockRestore();
  }
};

// Each app looks at the queue every second and notes why a run waits, by its own settings, and only once while nothing changes. Of two apps on one database, the one that looks last decides the note. This lets a test keep one of them from looking.
const looksOf = (opened: INestApplication) => {
  const provisioning = opened.get(ProvisionWork);
  const due = provisioning.due.bind(provisioning);
  const looking = new Set<Promise<void>>();
  let paused = 0;

  provisioning.due = async () => {
    if (paused > 0) {
      return;
    }

    const look = due();
    looking.add(look);

    try {
      await look;
    } finally {
      looking.delete(look);
    }
  };

  return {
    pause: async () => {
      paused += 1;
      await Promise.allSettled(looking);
    },
    resume: () => {
      paused -= 1;
    },
  };
};

describe('platform runner pool (e2e)', () => {
  let platformEndpoint: Awaited<ReturnType<typeof listening>>;
  let app: INestApplication;
  let looks: ReturnType<typeof looksOf>;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;

  const http = () => served(app);

  // A second app on the database of `app`, once its settings are on the platform pools. Until it is closed, `app` does not look at the queue.
  const openedBeside = async (
    env: NonNullable<Parameters<typeof openApp>[1]>['env'],
  ): Promise<INestApplication> => {
    await looks.pause();

    try {
      const opened = await openedOnceItsPoolsAreAdded({
        env,
        sharingDatabaseOf: app,
      });
      const close = opened.close.bind(opened);

      opened.close = async () => {
        try {
          await close();
        } finally {
          looks.resume();
        }
      };

      return opened;
    } catch (error) {
      looks.resume();
      throw error;
    }
  };

  const platformPools = () => app.get(PlatformPools);

  const queue = async (
    placement: string[][] = [],
    sandboxEnv: { variable: string; secret: string }[] = [],
    injectedSecrets: string[] = [],
    waitsOutHolds = false,
  ) => {
    const id = randomUUID();

    await db.insert(schema.run).values({
      ...requestedBySpec(id),
      waitsOutHolds,
      id,
      workspaceId,
      harness: 'dev',
      state: 'queued',
      placement,
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        sandboxEnv,
        injectedSecrets,
      },
    });

    return id;
  };

  const platformRow = async () => {
    const row = firstOf(
      await db
        .select()
        .from(schema.runnerPool)
        .where(
          and(
            eq(schema.runnerPool.workspaceId, workspaceId),
            eq(schema.runnerPool.platform, true),
          ),
        ),
    );

    return row ?? null;
  };

  // A run whose secret the platform egress injects, claimed by the runner that the platform pool started for it.
  const claimedThroughEgress = async (withEgress: INestApplication) => {
    await http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/secrets`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'LINEAR_API_KEY',
        bindings: [{ host: 'mcp.linear.app', prefix: 'Bearer ' }],
        valueWo: 'lin_api_e2e_platform_pool',
        valueWoVersion: 1,
      })
      .expect(201);
    const runId = await queue([], [], ['LINEAR_API_KEY'], true);
    const call = await eventually(async () => {
      await withEgress.get(ProvisionWork).due();
      return platformEndpoint.calls.find((each) => runIdOf(each) === runId);
    });
    const { token, egress } = parsedAs<ProvisionCall>(call.body).data.runner;
    const proxyCredential = egress?.credential ?? '';

    await http()
      .post('/api/runners/register')
      .set('Authorization', `Bearer ${token}`)
      .send({ harnesses: [{ id: 'dev', models: [] }] })
      .expect(201);
    await http()
      .post('/api/runners/claim')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    return { runId, token, proxyCredential };
  };

  const platformEnv = () => ({
    SPOTLIGHT_PLATFORM_POOL_URL: platformEndpoint.url,
    SPOTLIGHT_PLATFORM_POOL_SECRET: SECRET,
    SPOTLIGHT_PLATFORM_POOL_LABELS: [],
  });

  const setPlatformPool = (
    on: INestApplication,
    enabled: unknown,
    token: string | null = ADMIN_TOKEN,
    id = workspaceId,
  ) => {
    const call = served(on).put(`/api/admin/workspaces/${id}/platform-pool`);

    return (
      nonEmpty(token) ? call.set('Authorization', `Bearer ${token}`) : call
    ).send({
      enabled,
    });
  };

  beforeAll(async () => {
    platformEndpoint = await listening();
    app = await openedOnceItsPoolsAreAdded({
      env: { ...platformEnv(), SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
    });
    db = app.get<DrizzleDatabase>(DRIZZLE);
    looks = looksOf(app);
  });

  afterAll(async () => {
    await app.close();
    platformEndpoint.server.close();
  });

  beforeEach(async () => {
    workspaceId = `platform-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
    await platformPools().add(WorkspaceId.of(workspaceId));
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, workspaceId));
    await db
      .delete(schema.runGrants)
      .where(eq(schema.runGrants.workspaceId, workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, workspaceId));
    await deleteRunnersOf(db, workspaceId);
    await unseat();
  });

  it('adds the platform pool to a workspace created through the API, when identity.workspace-created.v1 arrives', async () => {
    const slug = `acme-${randomUUID().slice(0, 8)}`;
    // Another person makes the workspace, so that the cleanup of the seated team keeps working. The database is dropped with the app.
    const founder = randomUUID();
    await db
      .insert(schema.user)
      .values({ id: founder, name: 'Ada', email: `${founder}@example.com` });
    const created = await http()
      .post('/api/workspaces')
      .set(TEST_USER_HEADER, founder)
      .send({
        name: 'Acme',
        slug,
        teamName: 'Core',
        survey: { jobFunction: 'engineering' },
      })
      .expect(201);
    const { id } = bodyOf<{ id: string }>(created);

    const row = firstOf(
      await eventually(async () => {
        const rows = await db
          .select()
          .from(schema.runnerPool)
          .where(eq(schema.runnerPool.workspaceId, id));

        return rows.length > 0 ? rows : null;
      }),
    );

    expect(row).toMatchObject({ key: 'spotlight', platform: true });
  });

  it('adds one platform pool to the workspace, with no provision URL or secret in its row', async () => {
    await platformPools().reconcile();

    const row = await platformRow();

    expect(row).toMatchObject({
      key: 'spotlight',
      platform: true,
      disabled: false,
      provisionUrl: null,
      provisionSecret: null,
      maxRuns: null,
    });
    expect(
      await db
        .select({ id: schema.runnerPool.id })
        .from(schema.runnerPool)
        .where(eq(schema.runnerPool.workspaceId, workspaceId)),
    ).toHaveLength(1);
  });

  it('adds the platform pool disabled where SPOTLIGHT_PLATFORM_POOL_INITIALLY says so, and promises no platform runners before', async () => {
    const holdingBack = await openedBeside({
      ...platformEnv(),
      SPOTLIGHT_PLATFORM_POOL_INITIALLY: 'disabled',
    });
    const fresh = WorkspaceId.of(`platform-${randomUUID().slice(0, 8)}`);
    const seat = await seatTeam(db, fresh.value);

    try {
      const promises = (on: INestApplication) =>
        on.get<RunnerReadinessPort>(RUNNER_READINESS).hasPlatformRunners(fresh);

      await expect(promises(app)).resolves.toBe(true);
      await expect(promises(holdingBack)).resolves.toBe(false);

      await holdingBack.get(PlatformPools).add(fresh);

      expect(
        await db
          .select({ disabled: schema.runnerPool.disabled })
          .from(schema.runnerPool)
          .where(eq(schema.runnerPool.workspaceId, fresh.value)),
      ).toEqual([{ disabled: true }]);
    } finally {
      await seat.unseat();
      await holdingBack.close();
    }
  });

  it('provisions a run that names no runners through the provisioner of the deployment, signed with its secret', async () => {
    const runId = await queue();

    const call = await eventually(async () =>
      platformEndpoint.calls.find((each) => runIdOf(each) === runId),
    );
    const signed = `${String(call.headers['webhook-id'])}.${String(call.headers['webhook-timestamp'])}.${call.body}`;
    const key = Buffer.from(SECRET.slice('whsec_'.length), 'base64');

    expect(call.headers['webhook-signature']).toBe(
      `v1,${createHmac('sha256', key).update(signed).digest('base64')}`,
    );
    expect(parsedAs<ProvisionCall>(call.body).data).toMatchObject({
      pool: 'spotlight',
      workspaceId,
    });
  });

  it('keeps a run with a real secret value in its sandbox waiting until the operator allows the platform pool secrets, also when its row does not say so', async () => {
    const runId = await queue(
      [],
      [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }],
    );

    const wait = await eventually(async () =>
      firstOf(
        await db
          .select({ reason: schema.runWait.reason })
          .from(schema.runWait)
          .where(eq(schema.runWait.runId, runId)),
      ),
    );

    expect(wait).toEqual({ reason: 'platform-pool-not-allowed' });
    expect(platformEndpoint.calls.map(runIdOf)).not.toContain(runId);
    expect(
      await db
        .select({
          state: schema.run.state,
          reservedFor: schema.run.reservedFor,
          usesSecrets: schema.run.usesSecrets,
        })
        .from(schema.run)
        .where(eq(schema.run.id, runId)),
    ).toEqual([{ state: 'queued', reservedFor: null, usesSecrets: true }]);

    await db
      .update(schema.runnerPool)
      .set({ allowsSecrets: true })
      .where(eq(schema.runnerPool.workspaceId, workspaceId));

    await eventually(async () =>
      platformEndpoint.calls.some((each) => runIdOf(each) === runId),
    );

    const slug = firstOf(
      await db
        .select({ slug: schema.workspace.slug })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, workspaceId)),
    )?.slug;
    const fleet = await http()
      .get(`/api/workspaces/${slug}/runners`)
      .set(TEST_USER_HEADER, owner)
      .expect(200);

    expect(
      bodyOf<{ runners: { source: { platform: unknown } }[] }>(
        fleet,
      ).runners.map((each) => each.source.platform),
    ).toContainEqual({
      egress: false,
      allowsSecrets: true,
      hasProvisioner: true,
    });
  });

  it('gives no secret value to a runner of the platform pool once the operator took the permission away, and lets the run wait again', async () => {
    const allowSecrets = (allowsSecrets: boolean) =>
      app
        .get(CommandBus)
        .execute(new SetPlatformPoolCommand(workspaceId, { allowsSecrets }));

    await allowSecrets(true);
    const runId = await queue(
      [],
      [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }],
    );
    const call = await eventually(async () =>
      platformEndpoint.calls.find((each) => runIdOf(each) === runId),
    );
    const { token } = parsedAs<ProvisionCall>(call.body).data.runner;

    await http()
      .post('/api/runners/register')
      .set('Authorization', `Bearer ${token}`)
      .send({ harnesses: [{ id: 'dev', models: [] }] })
      .expect(201);
    await http()
      .post('/api/runners/claim')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    // The egress of this runner fetched already, so the secrets are sealed to it.
    await fetchedFor(app.get<RunSecretFetchesPort>(RUN_SECRET_FETCHES), {
      workspaceId,
      runId,
      attempt: 1,
      injectedSecrets: [],
      recipient: recipient().written,
      sharedEgress: null,
    });
    await allowSecrets(false);

    const refused = await http()
      .post(`/api/runs/${runId}/sandbox-env`)
      .set('Authorization', `Bearer ${token}`)
      .send({ attempt: 1 })
      .expect(409);

    expect(JSON.stringify(refused.body)).toContain('waits in the queue again');

    const wait = await eventually(async () =>
      firstOf(
        await db
          .select({ reason: schema.runWait.reason })
          .from(schema.runWait)
          .where(eq(schema.runWait.runId, runId)),
      ),
    );

    expect(wait).toEqual({ reason: 'platform-pool-not-allowed' });
    expect(
      await db
        .select({
          state: schema.run.state,
          attempt: schema.run.attempt,
          reservedFor: schema.run.reservedFor,
        })
        .from(schema.run)
        .where(eq(schema.run.id, runId)),
    ).toEqual([{ state: 'queued', attempt: 1, reservedFor: null }]);
    // The egress of the next runner can fetch on the same attempt.
    expect(
      await db
        .select({
          recipient: schema.runGrants.recipient,
          leaseLost: schema.runGrants.leaseLost,
        })
        .from(schema.runGrants)
        .where(eq(schema.runGrants.runId, runId)),
    ).toEqual([{ recipient: null, leaseLost: false }]);
  });

  it('keeps the platform pool, with the permission that the operator took away, while the deployment sets no platform provisioner, gives its live runners no secret value then, and still lets the operator change the pool', async () => {
    const allowSecrets = (allowsSecrets: boolean) =>
      app
        .get(CommandBus)
        .execute(new SetPlatformPoolCommand(workspaceId, { allowsSecrets }));

    await allowSecrets(true);
    const runId = await queue(
      [],
      [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }],
    );
    const call = await eventually(async () =>
      platformEndpoint.calls.find((each) => runIdOf(each) === runId),
    );
    const { token } = parsedAs<ProvisionCall>(call.body).data.runner;

    await http()
      .post('/api/runners/register')
      .set('Authorization', `Bearer ${token}`)
      .send({ harnesses: [{ id: 'dev', models: [] }] })
      .expect(201);
    await http()
      .post('/api/runners/claim')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const kept = await platformRow();
    const unset = await openedBeside({ SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN });

    try {
      expect(await platformRow()).toEqual(kept);
      expect(kept).toMatchObject({ allowsSecrets: true });

      const slug = firstOf(
        await db
          .select({ slug: schema.workspace.slug })
          .from(schema.workspace)
          .where(eq(schema.workspace.id, workspaceId)),
      )?.slug;
      const fleet = await served(unset)
        .get(`/api/workspaces/${slug}/runners`)
        .set(TEST_USER_HEADER, owner)
        .expect(200);

      expect(
        bodyOf<{ runners: { source: { platform: unknown } }[] }>(
          fleet,
        ).runners.map((each) => each.source.platform),
      ).toContainEqual({
        egress: false,
        allowsSecrets: true,
        hasProvisioner: false,
      });

      await served(unset)
        .post(`/api/runs/${runId}/sandbox-env`)
        .set('Authorization', `Bearer ${token}`)
        .send({ attempt: 1 })
        .expect(409);

      await served(unset)
        .put(`/api/admin/workspaces/${workspaceId}/platform-pool`)
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
        .send({ allowsSecrets: false })
        .expect(200);
    } finally {
      await unset.close();
    }

    const setAgain = await openedBeside({
      ...platformEnv(),
      SPOTLIGHT_PLATFORM_POOL_ALLOWS: ['secrets'],
    });

    try {
      expect(await platformRow()).toMatchObject({
        id: kept?.id,
        disabled: false,
        allowsSecrets: false,
      });
    } finally {
      await setAgain.close();
    }
  });

  it('lets a live runner of the platform pool through the platform egress, which injects its secrets, only while the deployment sets the platform provisioner', async () => {
    const egressEnv = {
      SPOTLIGHT_PLATFORM_EGRESS_URL: 'https://egress.example.com',
      SPOTLIGHT_PLATFORM_EGRESS_TOKEN: 'e'.repeat(32),
    };
    const credential = randomUUID();
    const runId = await queue();

    await eventually(async () =>
      platformEndpoint.calls.some((each) => runIdOf(each) === runId),
    );
    await db
      .update(schema.runner)
      .set({
        proxyCredentialHash: app
          .get<TokenIssuer>(TOKEN_ISSUER)
          .hash(credential),
      })
      .where(eq(schema.runner.workspaceId, workspaceId));

    const set = await openedBeside({
      ...platformEnv(),
      ...egressEnv,
      SPOTLIGHT_PLATFORM_POOL_EGRESS: 'spotlight',
    });
    const unset = await openedBeside(egressEnv);
    const authorized = (on: INestApplication) =>
      on
        .get<RunnerEgressPort>(RUNNER_EGRESS)
        .authorizeRunner({ egressId: 'spotlight' }, credential, new Date());

    try {
      await expect(authorized(set)).resolves.toMatchObject({
        workspaceId,
        work: null,
      });
      await expect(authorized(unset)).resolves.toBeNull();
    } finally {
      await set.close();
      await unset.close();
    }
  });

  it('puts the run of a task back on the queue when egress turns it away while the deployment sets no platform provisioner, starts no runner for it then, and starts one once the provisioner is set again', async () => {
    const egressToken = 'e'.repeat(32);
    const egressEnv = {
      SPOTLIGHT_PLATFORM_EGRESS_URL: 'https://egress.example.com',
      SPOTLIGHT_PLATFORM_EGRESS_TOKEN: egressToken,
    };
    const withProvisioner = () =>
      openedBeside({
        ...platformEnv(),
        ...egressEnv,
        SPOTLIGHT_PLATFORM_POOL_EGRESS: 'spotlight',
      });
    const set = await withProvisioner();
    const claimed = await (async () => {
      try {
        await app
          .get(CommandBus)
          .execute(
            new SetPlatformPoolCommand(workspaceId, { allowsSecrets: true }),
          );
        return await claimedThroughEgress(set);
      } finally {
        await set.close();
      }
    })();
    const { runId, token, proxyCredential } = claimed;
    const callsForRun = () =>
      platformEndpoint.calls.filter((each) => runIdOf(each) === runId).length;
    const stored = () =>
      db
        .select({
          state: schema.run.state,
          attempt: schema.run.attempt,
          heldAttempts: schema.run.heldAttempts,
        })
        .from(schema.run)
        .where(eq(schema.run.id, runId));
    const unset = await openedBeside(egressEnv);

    try {
      const checked = await served(unset)
        .post('/api/egress/active-runs')
        .set('Authorization', `Bearer ${egressToken}`)
        .send({ proxyCredentials: [proxyCredential] })
        .expect(200);
      expect(bodyOf<{ active: string[] }>(checked).active).toEqual([]);

      await served(unset)
        .post(`/api/runs/${runId}/completion`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          exitCode: 1,
          outcome: 'failed',
          message: 'API Error: 407 Egress does not know this sandbox.',
        })
        .expect(204);

      const waiting = [{ state: 'queued', attempt: 2, heldAttempts: [1] }];
      expect(await stored()).toEqual(waiting);
      expect(
        await db
          .select({ cause: schema.harnessHold.cause })
          .from(schema.harnessHold)
          .where(eq(schema.harnessHold.workspaceId, workspaceId)),
      ).toEqual([]);

      for (let round = 0; round < 3; round++) {
        await unset.get(ProvisionWork).due();
      }
      expect(callsForRun()).toBe(1);
      expect(await stored()).toEqual(waiting);
      const wait = await eventually(async () => {
        await unset.get(ProvisionWork).due();

        return firstOf(
          await db
            .select({ reason: schema.runWait.reason })
            .from(schema.runWait)
            .where(eq(schema.runWait.runId, runId)),
        );
      });
      expect(wait).toEqual({ reason: 'no-pool-matches' });
    } finally {
      await unset.close();
    }

    const setAgain = await withProvisioner();

    try {
      await eventually(async () => {
        await setAgain.get(ProvisionWork).due();

        return callsForRun() > 1;
      });
    } finally {
      await setAgain.close();
    }
  });

  it('stops the platform egress from injecting the secrets of a run once the operator took the permission away, says why, and leaves the run its network', async () => {
    const egressToken = 'e'.repeat(32);
    const withEgress = await openedBeside({
      ...platformEnv(),
      SPOTLIGHT_PLATFORM_EGRESS_URL: 'https://egress.example.com',
      SPOTLIGHT_PLATFORM_EGRESS_TOKEN: egressToken,
      SPOTLIGHT_PLATFORM_POOL_EGRESS: 'spotlight',
    });
    const allowSecrets = (allowsSecrets: boolean) =>
      app
        .get(CommandBus)
        .execute(new SetPlatformPoolCommand(workspaceId, { allowsSecrets }));
    const asEgress = (path: string, body: object) =>
      served(withEgress)
        .post(`/api/egress/${path}`)
        .set('Authorization', `Bearer ${egressToken}`)
        .send(body);

    try {
      await allowSecrets(true);
      const { runId, token, proxyCredential } =
        await claimedThroughEgress(withEgress);

      const fetched = async () =>
        bodyOf<{ bound: string[]; secrets: unknown[]; denied: unknown[] }>(
          await asEgress('secrets', {
            proxyCredential,
            recipient: recipient().written,
          }).expect(200),
        );
      const active = async () =>
        bodyOf<{ active: string[] }>(
          await asEgress('active-runs', {
            proxyCredentials: [proxyCredential],
          }).expect(200),
        ).active;

      expect(await fetched()).toMatchObject({
        bound: ['mcp.linear.app'],
        secrets: [{ secret: 'LINEAR_API_KEY' }],
        denied: [],
      });
      expect(await active()).toEqual([proxyCredential]);

      await allowSecrets(false);

      expect(await active()).toEqual([]);
      await asEgress('authorize', { proxyCredential }).expect(200);
      expect(await fetched()).toMatchObject({
        bound: ['mcp.linear.app'],
        secrets: [],
        denied: [
          {
            secret: 'LINEAR_API_KEY',
            reason:
              'The operator of this deployment does not let the platform pool use secrets now.',
          },
        ],
      });
      expect(
        await db
          .select({ state: schema.run.state, attempt: schema.run.attempt })
          .from(schema.run)
          .where(eq(schema.run.id, runId)),
      ).toEqual([{ state: 'claimed', attempt: 1 }]);

      await allowSecrets(true);

      expect(await active()).toEqual([proxyCredential]);
      expect((await fetched()).secrets).toHaveLength(1);

      await allowSecrets(false);
      await http()
        .post(`/api/runs/${runId}/completion`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          exitCode: 1,
          outcome: 'failed',
          message:
            'Failed to authenticate. API Error: 403 Egress did not send this request to mcp.linear.app, because Spotlight does not let this run use secret LINEAR_API_KEY. Reason: The operator of this deployment does not let the platform pool use secrets now.',
        })
        .expect(204);

      expect(
        await db
          .select({ cause: schema.harnessHold.cause })
          .from(schema.harnessHold)
          .where(eq(schema.harnessHold.workspaceId, workspaceId)),
      ).toEqual([]);

      const callsForRun = () =>
        platformEndpoint.calls.filter((each) => runIdOf(each) === runId);
      const provisionedAgain = async () => {
        await withEgress.get(ProvisionWork).due();

        return callsForRun().length > 1;
      };

      await eventually(async () => {
        const wait = firstOf(
          await db
            .select({ reason: schema.runWait.reason })
            .from(schema.runWait)
            .where(eq(schema.runWait.runId, runId)),
        );

        return (
          wait?.reason === 'platform-pool-not-allowed' || provisionedAgain()
        );
      });
      for (let round = 0; round < 3; round++) {
        expect(await provisionedAgain()).toBe(false);
      }
      expect(
        await db
          .select({
            state: schema.run.state,
            attempt: schema.run.attempt,
            heldAttempts: schema.run.heldAttempts,
          })
          .from(schema.run)
          .where(eq(schema.run.id, runId)),
      ).toEqual([{ state: 'queued', attempt: 2, heldAttempts: [1] }]);

      await allowSecrets(true);
      await eventually(provisionedAgain);
    } finally {
      await withEgress.close();
    }
  });

  it('keeps a run that a pull pool of the workspace fits off the platform pool', async () => {
    await http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'ephemeral', labels: ['on-premises'] })
      .expect(201);
    const runId = await queue([['on-premises']]);

    await app.get(ProvisionWork).due();

    expect(platformEndpoint.calls.map(runIdOf)).not.toContain(runId);
  });

  it('keeps a run that a push pool of the workspace fits off the platform pool', async () => {
    const own = await listening();

    try {
      await http()
        .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
        .set(TEST_USER_HEADER, owner)
        .set('Idempotency-Key', randomUUID())
        .send({
          key: 'sandboxes',
          labels: ['sandbox'],
          provision: { url: own.url, secret: OWN_SECRET, secretVersion: 1 },
        })
        .expect(201);
      const runId = await queue([['sandbox']]);

      await eventually(async () =>
        own.calls.some((each) => runIdOf(each) === runId),
      );

      expect(platformEndpoint.calls.map(runIdOf)).not.toContain(runId);
    } finally {
      own.server.close();
    }
  });

  it('leaves the platform pool out of the pools that Terraform reads, and refuses a pool with its key', async () => {
    const listed = await http()
      .get(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .expect(200);

    expect(listed.body).toMatchObject({ items: [] });

    const refused = await http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({
        key: 'spotlight',
        provision: { url: platformEndpoint.url, secret: OWN_SECRET },
      });

    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain(
      'the key of the platform pool that Spotlight adds to each workspace',
    );

    const row = await platformRow();

    await http()
      .get(`/api/v1/resources/runner-pools/${row?.id}`)
      .set(TEST_USER_HEADER, owner)
      .expect(404);
  });

  it('provisions nothing through the platform pool of a workspace whose operator disabled it, also after a restart', async () => {
    await expect(
      app
        .get(CommandBus)
        .execute(new SetPlatformPoolCommand(workspaceId, { enabled: false })),
    ).resolves.toEqual({
      outcome: 'disabled',
      allowsSecrets: false,
      allowsReviewWork: false,
      maxRuns: null,
    });
    await platformPools().reconcile();
    const runId = await queue();

    await app.get(ProvisionWork).due();

    expect(platformEndpoint.calls.map(runIdOf)).not.toContain(runId);
    expect(await platformRow()).toMatchObject({ disabled: true });
  });

  describe('the admin route that disables and enables it', () => {
    it('answers 404 while no admin token is set, and 401 without the admin token', async () => {
      const tokenless = await openedBeside(platformEnv());

      try {
        await setPlatformPool(tokenless, false).expect(404);
      } finally {
        await tokenless.close();
      }

      await setPlatformPool(app, false, null).expect(401);
      await setPlatformPool(app, false, `admin.${randomUUID()}`).expect(401);
      expect(await platformRow()).toMatchObject({ disabled: false });
    });

    it('disables and enables the platform pool, which takes work only while enabled, and records each change as made by Spotlight', async () => {
      await setPlatformPool(app, false).expect(200).expect({
        enabled: false,
        allowsSecrets: false,
        allowsReviewWork: false,
        maxRuns: null,
      });
      const waitingRun = await queue();

      await app.get(ProvisionWork).due();

      expect(platformEndpoint.calls.map(runIdOf)).not.toContain(waitingRun);

      await setPlatformPool(app, true).expect(200).expect({
        enabled: true,
        allowsSecrets: false,
        allowsReviewWork: false,
        maxRuns: null,
      });

      await eventually(async () =>
        platformEndpoint.calls.some((each) => runIdOf(each) === waitingRun),
      );

      const changes = await http()
        .get(`/api/workspaces/${workspaceId}/configuration-changes`)
        .set(TEST_USER_HEADER, owner)
        .expect(200);
      const updated = bodyOf<
        readonly {
          resource: string;
          key: string;
          action: string;
          by: { kind: string };
          details: Record<string, unknown>;
        }[]
      >(changes).filter(
        (each) => each.resource === 'runner-pool' && each.action === 'updated',
      );

      expect(updated).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: 'spotlight',
            by: expect.objectContaining({ kind: 'spotlight' }) as unknown,
            details: expect.objectContaining({ disabled: true }) as unknown,
          }),
          expect.objectContaining({
            key: 'spotlight',
            details: expect.objectContaining({ disabled: false }) as unknown,
          }),
        ]),
      );
    });

    it('gives an agent that was added while nothing could run it a harness once the pool is enabled', async () => {
      await setPlatformPool(app, false).expect(200);
      const { id, harness } = bodyOf<{ id: string; harness: string | null }>(
        await http()
          .post(`/api/teams/${workspaceId}/agents`)
          .set(TEST_USER_HEADER, owner)
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'Juno' })
          .expect(201),
      );

      expect(harness).toBeNull();

      await setPlatformPool(app, true).expect(200);

      await eventually(async () => {
        const read = await http()
          .get(`/api/agents/${id}`)
          .set(TEST_USER_HEADER, owner)
          .expect(200);

        return bodyOf<{ harness: string | null }>(read).harness;
      });
    });

    it('allows the platform pool secrets and review work, leaving enabled as it is, and records the change', async () => {
      await served(app)
        .put(`/api/admin/workspaces/${workspaceId}/platform-pool`)
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
        .send({ allowsSecrets: true, allowsReviewWork: true })
        .expect(200)
        .expect({
          enabled: true,
          allowsSecrets: true,
          allowsReviewWork: true,
          maxRuns: null,
        });

      expect(await platformRow()).toMatchObject({
        disabled: false,
        allowsSecrets: true,
        allowsReviewWork: true,
      });
    });

    it('runs no more at a time than the limit it sets, and refuses a limit that is no whole number from 1', async () => {
      const limitTo = (maxRuns: number | null) =>
        served(app)
          .put(`/api/admin/workspaces/${workspaceId}/platform-pool`)
          .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
          .send({ maxRuns });
      const provisioned = (runs: readonly string[]) =>
        runs.filter((each) =>
          platformEndpoint.calls.some((call) => runIdOf(call) === each),
        );

      await limitTo(0).expect(422);
      const limited = await limitTo(1).expect(200);
      expect(bodyOf<{ maxRuns: number }>(limited).maxRuns).toBe(1);

      const runs = [await queue(), await queue()];

      await eventually(async () => provisioned(runs).length > 0);
      await app.get(ProvisionWork).due();
      expect(provisioned(runs)).toHaveLength(1);

      await limitTo(null).expect(200);
      await eventually(async () => {
        await app.get(ProvisionWork).due();
        return provisioned(runs).length === 2;
      });
      expect(await platformRow()).toMatchObject({ maxRuns: null });
    });

    it('says why a run that uses secrets waits while the pool is disabled, and gives it no runner once the pool is enabled with a run limit but without the permission for secrets', async () => {
      const change = (body: object) =>
        served(app)
          .put(`/api/admin/workspaces/${workspaceId}/platform-pool`)
          .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
          .send(body)
          .expect(200);
      const waitsFor = (runId: string, reason: string) =>
        eventually(async () => {
          await app.get(ProvisionWork).due();

          return (
            firstOf(
              await db
                .select({ reason: schema.runWait.reason })
                .from(schema.runWait)
                .where(eq(schema.runWait.runId, runId)),
            )?.reason === reason
          );
        });
      const provisioned = (runId: string) =>
        platformEndpoint.calls.some((each) => runIdOf(each) === runId);

      await change({ enabled: false });
      const withSecret = await queue(
        [],
        [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }],
      );
      await waitsFor(withSecret, 'platform-pool-disabled');

      await change({ enabled: true, maxRuns: 1 });
      await waitsFor(withSecret, 'platform-pool-not-allowed');

      // The run that waits for the permission takes none of the room.
      const withoutSecret = await queue();
      await eventually(async () => provisioned(withoutSecret));
      await waitsFor(withSecret, 'platform-pool-not-allowed');
      expect(provisioned(withSecret)).toBe(false);

      await change({ allowsSecrets: true });
      await waitsFor(withSecret, 'no-pool-has-room');
      expect(provisioned(withSecret)).toBe(false);

      await change({ maxRuns: null });
      await eventually(async () => provisioned(withSecret));
    });

    it('refuses a body without enabled, and finds no workspace that names none', async () => {
      await setPlatformPool(app, 'no').expect(400);
      await setPlatformPool(app, false, ADMIN_TOKEN, randomUUID()).expect(404);
    });

    it('says that the workspace has its own pool with the key spotlight', async () => {
      const own = `platform-${randomUUID().slice(0, 8)}`;
      const seat = await seatTeam(db, own);

      try {
        await db.insert(schema.runnerPool).values({
          id: randomUUID(),
          workspaceId: own,
          key: 'spotlight',
          tokenHash: randomUUID().replaceAll('-', '').repeat(2),
        });

        const refused = await setPlatformPool(app, false, ADMIN_TOKEN, own);

        expect(refused.status).toBe(409);
        expect(JSON.stringify(refused.body)).toContain(
          'already has a runner pool named spotlight',
        );
      } finally {
        await deleteRunnersOf(db, own);
        await seat.unseat();
      }
    });

    it('says that the deployment adds no platform pool while it sets no platform provisioner', async () => {
      const unset = await openApp(undefined, {
        env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
      });

      try {
        const id = `platform-${randomUUID().slice(0, 8)}`;
        const seat = await seatTeam(unset.get<DrizzleDatabase>(DRIZZLE), id);
        const refused = await setPlatformPool(unset, false, ADMIN_TOKEN, id);

        expect(refused.status).toBe(409);
        expect(JSON.stringify(refused.body)).toContain(
          'No platform pool is configured for this workspace',
        );
        await seat.unseat();
      } finally {
        await unset.close();
      }
    });
  });
});
