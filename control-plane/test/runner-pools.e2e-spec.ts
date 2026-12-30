import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

import {
  CHANGE_STACK_READER,
  type ChangeStackReaderPort,
} from '@change-review/application/ports/change-stack-reader.port';
import { checkReasonText } from '@change-review/application/rendering/check-reason.text';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { TokenHolder } from '@runners/domain/value-objects/token-holder.vo';
import { DrizzleUsedTokens } from '@runners/infrastructure/persistence/drizzle/ledgers/used-tokens.ledger';
import { POOL_TOKEN_HEADER } from '@runners/presentation/http/controllers/runner-pool-resource.controller';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import {
  RUN_REPOSITORY,
  type RunRepository,
} from '@runs/domain/repositories/run.repository';
import { JournalSeq } from '@runs/domain/value-objects/journal-seq.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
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
import { bodyOf, parsedAs } from './support/body';
import { awaitingCheck } from './support/change-stacks';
import { eventually } from './support/eventually';
import { firstEmptyAttempt } from './support/first-empty-attempt';
import { addressOf } from './support/http-server';
import { definitionOf } from './support/line-definition';
import { E2E_LONG_POLL_MS } from './support/long-poll';
import { deleteRunnersOf } from './support/runners';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { listSetUp, seatTeam } from './support/team';

const HARNESSES = [{ id: 'dev', models: [] }];

const DEFAULT_IMAGE = 'ghcr.io/acme/runner:main';

const WIDGETS = 'ghcr.io/acme/widgets:1';

const HOST = 'host-ephemeral-1';

const SECRET = `whsec_${Buffer.from('p'.repeat(32)).toString('base64')}`;

const RUN = randomUUID().replaceAll('-', '');

const tokenOf = (seed: string): string => `${seed.repeat(8)}${RUN}`;

const sha256Of = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

interface Pool {
  readonly id: string;
  readonly version: number;
  readonly workspaceId: string;
  readonly errors: readonly unknown[];
}

interface Claim {
  readonly work: unknown;
  readonly token: string;
  readonly runnerId: string;
  readonly reason: string;
}

interface RunnerClaim {
  readonly run: { readonly id: string };
  readonly check: { readonly runId: string };
}

interface Fleet {
  readonly hosts: readonly unknown[];
  readonly runners: readonly unknown[];
}

interface ProvisionCall {
  readonly data: {
    readonly runId: string;
    readonly runner: { readonly token: string };
  };
}

interface Provisioned {
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

const listening = async (
  answer: (call: Provisioned) => number,
): Promise<{ server: Server; url: string; calls: Provisioned[] }> => {
  const calls: Provisioned[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const call = { headers: request.headers, body };
      calls.push(call);
      response.statusCode = answer(call);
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

// Holds the port and drops each connection, so no server another test opens can answer on it.
const unreachable = async (): ReturnType<typeof listening> => {
  const endpoint = await listening(() => 202);
  endpoint.server.on('connection', (socket) => socket.destroy());

  return endpoint;
};

describe('runner pools (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;

  const http = () => served(app);

  const create = (body: object) =>
    http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Spotlight-Client', 'terraform-provider/0.2.0')
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const update = (id: string, version: number, body: object) =>
    http()
      .put(`/api/v1/resources/runner-pools/${id}`)
      .set(TEST_USER_HEADER, owner)
      .set('If-Match', `"${version}"`)
      .send(body);

  const queue = async (
    placement: string[][] = [],
    image: string | null = null,
  ) => {
    const id = randomUUID();

    await db.insert(schema.run).values({
      ...requestedBySpec(id),
      id,
      workspaceId,
      harness: 'dev',
      state: 'queued',
      placement,
      placementImage: image,
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });

    return id;
  };

  const checkReadFor = async (runId: string | null) => {
    if (!nonEmpty(runId)) {
      throw new Error('the check belongs to no run');
    }

    const stack = firstOf(
      await app
        .get<ChangeStackReaderPort>(CHANGE_STACK_READER)
        .ofRun(RunId.of(runId), UserId.of('nobody'), new Date()),
    );

    return stack?.check
      ? { ...stack.check, reason: checkReasonText(stack.check) }
      : null;
  };

  const claimWith = (token: string, host = HOST, image = DEFAULT_IMAGE) =>
    http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${token}`)
      .send({ host, image });

  const heartbeat = (
    token: string,
    host = HOST,
    running: string[] = [],
    bootId = 'boot_1',
    release = '0.1.0',
  ) =>
    http()
      .put(`/api/hosts/${host}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        bootId,
        name: 'build-box',
        release,
        containerRuntime: 'docker',
        capacity: 2,
        running,
        images: [
          { image: DEFAULT_IMAGE, isDefault: true, harnesses: HARNESSES },
          { image: WIDGETS, isDefault: false, harnesses: HARNESSES },
        ],
      });

  const hostRow = async (host = HOST) => {
    const row = firstOf(
      await db
        .select()
        .from(schema.runnerHost)
        .where(eq(schema.runnerHost.id, host)),
    );

    return row ?? null;
  };

  const runnerCall = (token: string) => ({
    renew: (runId: string) =>
      http()
        .post(`/api/runs/${runId}/lease`)
        .set('Authorization', `Bearer ${token}`),
    complete: (runId: string) =>
      http()
        .post(`/api/runs/${runId}/completion`)
        .set('Authorization', `Bearer ${token}`)
        .send({ exitCode: 0, outcome: 'ended' }),
  });

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `pools-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.githubConnection)
      .where(eq(schema.githubConnection.workspaceId, workspaceId));
    await deleteRunnersOf(db, workspaceId);
    await db
      .delete(schema.chat)
      .where(eq(schema.chat.workspaceId, workspaceId));
    await unseat();
  });

  describe('a pull pool', () => {
    it('swaps its token, at each claim, for a credential good for that one run', async () => {
      const token = tokenOf('a');
      await create({ key: 'ephemeral', labels: ['linux'], token }).expect(201);
      await heartbeat(token).expect(200);
      const runId = await queue([['linux']]);

      const claimed = (await claimWith(token).expect(200)) as Answer<Claim>;

      expect(claimed.body.work).toMatchObject({
        kind: 'run',
        run: { id: runId },
      });
      expect(claimed.body.token).not.toBe(token);
      await runnerCall(claimed.body.token).renew(runId).expect(201);
      await runnerCall(token).renew(runId).expect(401);

      const started = firstOf(
        await db
          .select({
            poolId: schema.runner.poolId,
            trustId: schema.runner.trustId,
            hostId: schema.runner.hostId,
          })
          .from(schema.runner)
          .where(eq(schema.runner.id, claimed.body.runnerId)),
      );

      expect(started).toMatchObject({ trustId: null, hostId: HOST });
      expect(started?.poolId).toEqual(expect.any(String));
    });

    it('tells a host how new its runner must be, what harnesses to look for and which images to serve, and does not accept a token it does not know', async () => {
      const token = tokenOf('i');
      await create({ key: 'ephemeral', token }).expect(201);
      await http()
        .post(`/api/v1/resources/teams/${workspaceId}/lines`)
        .set(TEST_USER_HEADER, owner)
        .set('Idempotency-Key', randomUUID())
        .send({
          ...definitionOf(BUILT_IN_LINES[0]),
          repositories: [{ name: 'acme/widgets', image: WIDGETS }],
        })
        .expect(201);

      const required = await http()
        .get('/api/hosts/requirements')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(required.body).toEqual({
        host: { release: null, minimum: expect.any(String) as unknown },
        runner: { minimum: expect.any(String) as unknown },
        harnesses: expect.arrayContaining([
          expect.objectContaining({ id: 'claude-code' }),
        ]) as unknown,
        images: [WIDGETS],
        harnessKeys: [],
        workingCopies: null,
      });
      await http()
        .get('/api/hosts/requirements')
        .set('Authorization', `Bearer ${tokenOf('y')}`)
        .expect(401);
    });

    it('hands work naming an image only to a claim in that image, and work naming none only to a claim in the host’s default image', async () => {
      const token = tokenOf('w');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token).expect(200);
      const inWidgets = await queue([], WIDGETS);

      await claimWith(token, HOST, DEFAULT_IMAGE).expect(204);
      const unreported = (await claimWith(
        token,
        HOST,
        'ghcr.io/acme/elsewhere:1',
      ).expect(409)) as Answer<Claim>;
      expect(unreported.body.reason).toBe('image-unreported');

      const supported = (await claimWith(token, HOST, WIDGETS).expect(
        200,
      )) as Answer<Claim>;

      expect(supported.body.work).toMatchObject({
        kind: 'run',
        run: { id: inWidgets },
      });

      const anywhere = await queue();

      await claimWith(token, HOST, WIDGETS).expect(204);

      const inDefaultImage = (await claimWith(token).expect(
        200,
      )) as Answer<Claim>;

      expect(inDefaultImage.body.work).toMatchObject({
        kind: 'run',
        run: { id: anywhere },
      });
    });

    it('issues a token Terraform does not store when none is given', async () => {
      const made = (await create({ key: 'ephemeral' }).expect(
        201,
      )) as Answer<Pool>;
      const issued = made.headers[POOL_TOKEN_HEADER.toLowerCase()];
      await queue();

      expect(issued).toEqual(expect.any(String));
      expect(made.body).toMatchObject({ mode: 'pull', provision: null });
      await heartbeat(issued).expect(200);
      await claimWith(issued).expect(200);
    });

    it('answers nothing when no run fits, and does not accept a token it does not know', async () => {
      const token = tokenOf('b');
      await create({ key: 'ephemeral', labels: ['linux'], token }).expect(201);
      await heartbeat(token).expect(200);
      await queue([['gpu']]);

      await claimWith(token).expect(204);
      await claimWith(tokenOf('z')).expect(401);
    });

    it('gives out no more runs at once than maxRuns, keeping a host that requests more waiting out its poll', async () => {
      const token = tokenOf('c');
      await create({ key: 'ephemeral', token, maxRuns: 1 }).expect(201);
      await heartbeat(token).expect(200);
      await queue();
      await queue();

      await claimWith(token).expect(200);
      const requestedAt = Date.now();
      await claimWith(token).expect(204);

      expect(Date.now() - requestedAt).toBeGreaterThanOrEqual(E2E_LONG_POLL_MS);
    });

    it('hands a run queued while a claim waits to that claim, before its poll ends', async () => {
      const token = tokenOf('w');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token).expect(200);
      const emptied = firstEmptyAttempt(app);
      const waiting = claimWith(token).then((answer) => answer);
      await emptied;

      const run = Run.enqueue({
        id: RunId.of(randomUUID()),
        workspaceId: WorkspaceId.of(workspaceId),
        harness: HarnessId.of('dev'),
        ...orderedFor.spec(),
        spec: RunSpec.of({
          command: { executable: 'sh', args: [] },
          briefing: 'do the thing',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        }),
      });
      await app
        .get<TransactionPort>(TRANSACTION)
        .inTransaction(() => app.get<RunRepository>(RUN_REPOSITORY).add(run));
      const answer = await waiting;

      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({
        work: { kind: 'run', run: { id: run.id.value } },
      });
    });

    it('hands a host a waiting check before a run queued earlier, so queued runs cannot starve checks', async () => {
      const token = tokenOf('d');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token).expect(200);
      const runId = await queue();
      const stackId = await awaitingCheck(db, workspaceId, []);

      const first = await claimWith(token).expect(200);
      const second = await claimWith(token).expect(200);

      expect(first.body).toMatchObject({
        work: { kind: 'check', check: { stackId } },
      });
      expect(second.body).toMatchObject({
        work: { kind: 'run', run: { id: runId } },
      });
    });

    it('rotates its token in place: the pool keeps its id, the old token stops working at once, and a claimed run finishes', async () => {
      const old = tokenOf('d');
      const made = (await create({
        key: 'ephemeral',
        token: old,
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;
      await heartbeat(old).expect(200);
      const runId = await queue();
      const claimed = (await claimWith(old).expect(200)) as Answer<Claim>;

      const rotated = (await update(made.body.id, made.body.version, {
        key: 'ephemeral',
        token: tokenOf('e'),
        tokenVersion: 2,
      }).expect(200)) as Answer<Pool>;

      expect(rotated.body).toMatchObject({ id: made.body.id, tokenVersion: 2 });
      await claimWith(old).expect(401);
      await runnerCall(claimed.body.token).renew(runId).expect(201);
      await runnerCall(claimed.body.token).complete(runId).expect(204);
      await eventually(
        async () =>
          (await runnerCall(claimed.body.token).renew(runId)).status === 401,
      );
    });

    it('does not rotate its token without a new one', async () => {
      const made = (await create({
        key: 'ephemeral',
        token: tokenOf('f'),
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;

      const rejected = (await update(made.body.id, made.body.version, {
        key: 'ephemeral',
        tokenVersion: 2,
      }).expect(422)) as Answer<Pool>;
      await queue();

      expect(rejected.body.errors).toEqual([
        expect.objectContaining({ path: 'token' }),
      ]);
      await heartbeat(tokenOf('f')).expect(200);
      await claimWith(tokenOf('f')).expect(200);
    });

    it('uses up a token it rotates away from, so no pool, itself included, can use it again', async () => {
      const old = tokenOf('aged');
      const made = (await create({
        key: 'ephemeral',
        token: old,
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;
      const rotated = (await update(made.body.id, made.body.version, {
        key: 'ephemeral',
        token: tokenOf('rotated'),
        tokenVersion: 2,
      }).expect(200)) as Answer<Pool>;

      const back = (await update(made.body.id, rotated.body.version, {
        key: 'ephemeral',
        token: old,
        tokenVersion: 3,
      }).expect(422)) as Answer<Pool>;
      const elsewhere = (await create({ key: 'sandboxes', token: old }).expect(
        422,
      )) as Answer<Pool>;

      for (const rejected of [back, elsewhere]) {
        expect(rejected.body.errors).toEqual([
          expect.objectContaining({
            path: 'token',
            message: expect.stringContaining(
              'Provide a new single-use pool token',
            ) as unknown,
          }),
        ]);
      }
      await claimWith(old).expect(401);
    });

    it('uses up the token of a deleted pool, so the pool that replaces it cannot use it', async () => {
      const token = tokenOf('deleted');
      const made = (await create({ key: 'ephemeral', token }).expect(
        201,
      )) as Answer<Pool>;
      await http()
        .delete(`/api/v1/resources/runner-pools/${made.body.id}`)
        .set(TEST_USER_HEADER, owner)
        .set('If-Match', `"${made.body.version}"`)
        .expect(204);

      const replaced = (await create({ key: 'ephemeral', token }).expect(
        422,
      )) as Answer<Pool>;

      expect(replaced.body.errors).toEqual([
        expect.objectContaining({
          path: 'token',
          message: expect.stringContaining(
            'Provide a new single-use pool token',
          ) as unknown,
        }),
      ]);
    });

    it('rejects the token of a live pool as in use, but lets that pool use it again', async () => {
      const token = tokenOf('used');
      const holder = (await create({
        key: 'ephemeral',
        token,
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;
      const other = (await create({
        key: 'sandboxes',
        token: tokenOf('other'),
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;

      const created = (await create({ key: 'burst', token }).expect(
        422,
      )) as Answer<Pool>;
      const rotated = (await update(other.body.id, other.body.version, {
        key: 'sandboxes',
        token,
        tokenVersion: 2,
      }).expect(422)) as Answer<Pool>;

      for (const rejected of [created, rotated]) {
        expect(rejected.body.errors).toEqual([
          expect.objectContaining({
            path: 'token',
            message: expect.stringContaining(
              'is already in use. Use a separate token for each pool',
            ) as unknown,
          }),
        ]);
      }
      await update(holder.body.id, holder.body.version, {
        key: 'ephemeral',
        token,
        tokenVersion: 2,
      }).expect(200);
    });

    it('lets only one pool use a token when two request it at once', async () => {
      const token = tokenOf('raced');

      const answers = await Promise.all(
        ['ephemeral', 'sandboxes'].map(
          async (key) => (await create({ key, token })) as Answer<Pool>,
        ),
      );

      expect(answers.map((each) => each.status).sort((a, b) => a - b)).toEqual([
        201, 422,
      ]);
      expect(answers.find((each) => each.status === 422)?.body.errors).toEqual([
        expect.objectContaining({
          path: 'token',
          message: expect.stringContaining(
            'is already in use. Use a separate token for each pool',
          ) as unknown,
        }),
      ]);
    });

    it('rejects a used token by the ledger’s key alone, as it would a use that races past the check', async () => {
      const token = tokenOf('ledgered');
      const made = (await create({
        key: 'ephemeral',
        token,
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;
      await update(made.body.id, made.body.version, {
        key: 'ephemeral',
        token: tokenOf('moved'),
        tokenVersion: 2,
      }).expect(200);
      const context = new DrizzleContext(db);
      const usedTokens = new DrizzleUsedTokens(context);

      await expect(
        context.inTransaction(() =>
          usedTokens.record(
            TokenHash.of(sha256Of(token)),
            TokenHolder.pool(PoolId.of(randomUUID())),
          ),
        ),
      ).resolves.toBe(false);
      expect(
        await db
          .select()
          .from(schema.runnerPool)
          .where(eq(schema.runnerPool.workspaceId, workspaceId)),
      ).toHaveLength(1);
    });

    it('stores only the sha256 of each used token, never the token', async () => {
      const first = tokenOf('first');
      const second = tokenOf('second');
      const made = (await create({
        key: 'ephemeral',
        token: first,
        tokenVersion: 1,
      }).expect(201)) as Answer<Pool>;
      await update(made.body.id, made.body.version, {
        key: 'ephemeral',
        token: second,
        tokenVersion: 2,
      }).expect(200);

      const used = await db
        .select()
        .from(schema.usedToken)
        .where(eq(schema.usedToken.holderId, made.body.id));

      expect(used.map((each) => each.tokenHash).sort()).toEqual(
        [sha256Of(first), sha256Of(second)].sort(),
      );
      expect(JSON.stringify(used)).not.toContain(first);
    });

    it('tells an autoscaler what waits for it, per label', async () => {
      const token = tokenOf('g');
      const made = (await create({
        key: 'ephemeral',
        labels: ['linux', 'gpu'],
        token,
        maxRuns: 3,
      }).expect(201)) as Answer<Pool>;
      await queue([['linux']]);
      await queue([['gpu']]);
      await queue([['arm']]);
      await heartbeat(token).expect(200);
      await claimWith(token).expect(200);

      const queued = (await http()
        .get(`/api/pools/${made.body.id}/queue`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)) as Answer<{ readonly labels: Record<string, number> }>;

      expect(queued.body).toEqual({
        pending: 1,
        running: 1,
        capacity: 2,
        labels: expect.objectContaining({}) as unknown,
      });
      expect(
        Object.values(queued.body.labels).reduce((sum, each) => sum + each, 0),
      ).toBe(1);
      await http()
        .get(`/api/pools/${randomUUID()}/queue`)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    });

    it('closes the Setup list once a host sends a heartbeat through it, in a workspace connected to GitHub and set up as code', async () => {
      const { list } = await listSetUp(
        db,
        new DrizzleTaskRepository(new DrizzleContext(db), {
          dispatch: async () => {},
        }),
        { workspaceId, teamId: workspaceId, owner },
      );
      await db.insert(schema.githubConnection).values({
        workspaceId,
        installationId: String(randomInt(1, 2 ** 31)),
        version: 1,
      });
      const resolvedNotes = () =>
        db
          .select({ body: schema.taskNote.body })
          .from(schema.taskNote)
          .where(
            and(
              eq(schema.taskNote.taskId, list.id.value),
              eq(schema.taskNote.form, 'resolved'),
            ),
          );

      const token = tokenOf('v');
      await create({ key: 'ephemeral', token }).expect(201);

      expect(await resolvedNotes()).toEqual([]);

      await heartbeat(token).expect(200);

      expect(
        await eventually(async () => {
          const notes = await resolvedNotes();

          return notes.length > 0 ? notes : null;
        }),
      ).toEqual([{ body: 'Everything on this list is done.' }]);
    });

    it('keeps the workspace from being deleted, and is audited as Spotlight’s configuration', async () => {
      await create({ key: 'ephemeral', token: tokenOf('h') }).expect(201);

      const workspace = (await http()
        .get(`/api/v1/resources/workspaces/${workspaceId}`)
        .set(TEST_USER_HEADER, owner)) as Answer<{ readonly version: number }>;
      const rejected = await http()
        .delete(`/api/v1/resources/workspaces/${workspaceId}`)
        .set(TEST_USER_HEADER, owner)
        .set('If-Match', `"${workspace.body.version}"`);

      expect(rejected.status).toBe(409);
      expect(JSON.stringify(rejected.body)).toContain('runner pool ephemeral');

      const changes = bodyOf<
        { resource: string; action: string; details: object }[]
      >(
        await http()
          .get(`/api/workspaces/${workspaceId}/configuration-changes`)
          .set(TEST_USER_HEADER, owner),
      );

      expect(
        changes
          .filter((each) => each.resource === 'runner-pool')
          .map((each) => [each.action, each.details]),
      ).toEqual([['created', { mode: 'pull' }]]);
    });
  });

  describe('a host', () => {
    it('is recorded at its first heartbeat, and updated after', async () => {
      const token = tokenOf('j');
      const pool = (await create({ key: 'ephemeral', token }).expect(
        201,
      )) as Answer<Pool>;

      const first = await heartbeat(token).expect(200);
      const created = await hostRow();

      expect(first.body).toEqual({
        workspace: pool.body.workspaceId,
        drain: [],
      });
      expect(created).toMatchObject({
        workspaceId: pool.body.workspaceId,
        poolId: pool.body.id,
        trustId: null,
        bootId: 'boot_1',
        name: 'build-box',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 2,
        running: [],
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      await heartbeat(token, HOST, ['run-1']).expect(200);
      const updated = await hostRow();

      expect(updated?.running).toEqual(['run-1']);
      expect(updated?.firstHeartbeatAt).toEqual(created?.firstHeartbeatAt);
      expect(updated?.onlineSince).toEqual(created?.firstHeartbeatAt);
      expect(updated?.lastHeartbeatAt.getTime()).toBeGreaterThan(
        created?.lastHeartbeatAt.getTime() ?? Number.POSITIVE_INFINITY,
      );
    });

    it('is online again from the first heartbeat after it restarts', async () => {
      const token = tokenOf('U');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token).expect(200);
      const before = await hostRow();

      await new Promise((resolve) => setTimeout(resolve, 20));
      await heartbeat(token, HOST, [], 'boot_2').expect(200);
      const restarted = await hostRow();

      expect(restarted?.bootId).toBe('boot_2');
      expect(restarted?.firstHeartbeatAt).toEqual(before?.firstHeartbeatAt);
      expect(restarted?.onlineSince).toEqual(restarted?.lastHeartbeatAt);
      expect(restarted?.onlineSince.getTime()).toBeGreaterThan(
        before?.onlineSince.getTime() ?? Number.POSITIVE_INFINITY,
      );
    });

    it('keeps one credential source for its life, rejecting the same host id through another pool', async () => {
      const token = tokenOf('k');
      const other = tokenOf('l');
      await create({ key: 'ephemeral', token }).expect(201);
      await create({ key: 'sandboxes', token: other }).expect(201);
      await heartbeat(token).expect(200);

      const inUse = await heartbeat(other).expect(409);
      expect(inUse.body).toMatchObject({ reason: 'host-in-use' });
      await heartbeat(tokenOf('x')).expect(401);
    });

    it('claims nothing for a host on a release older than the host minimum, and says how to update it', async () => {
      const token = tokenOf('outdated');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token, HOST, [], 'boot_1', 'v0.0.1').expect(200);
      await queue();

      const outdated = await claimWith(token).expect(409);
      expect(outdated.body).toMatchObject({
        reason: 'host-outdated',
        message: expect.stringContaining('spotlight update') as unknown,
      });
    });

    it('claims nothing for a host id that never sent a heartbeat', async () => {
      const token = tokenOf('p');
      await create({ key: 'ephemeral', token }).expect(201);
      await queue();

      const offline = await claimWith(token).expect(409);
      expect(offline.body).toMatchObject({ reason: 'host-unreported' });
      expect(await hostRow()).toBeNull();
    });

    it('claims nothing for a host id that reports through another pool', async () => {
      const token = tokenOf('q');
      const other = tokenOf('r');
      await create({ key: 'ephemeral', token }).expect(201);
      await create({ key: 'sandboxes', token: other }).expect(201);
      await heartbeat(token).expect(200);
      await queue();

      await claimWith(other).expect(409);
    });

    it('takes over a host id gone silent through another pool, which can then no longer claim for it', async () => {
      const token = tokenOf('s');
      const other = tokenOf('t');
      await create({ key: 'ephemeral', token }).expect(201);
      const taking = (await create({ key: 'sandboxes', token: other }).expect(
        201,
      )) as Answer<Pool>;
      await heartbeat(token).expect(200);
      const silentSince = new Date(Date.now() - 91_000);
      await db
        .update(schema.runnerHost)
        .set({
          firstHeartbeatAt: silentSince,
          onlineSince: silentSince,
          lastHeartbeatAt: silentSince,
        })
        .where(eq(schema.runnerHost.id, HOST));

      await heartbeat(other).expect(200);
      const rehomed = await hostRow();

      expect(rehomed).toMatchObject({ poolId: taking.body.id, trustId: null });
      expect(rehomed?.firstHeartbeatAt.getTime()).toBeGreaterThan(
        silentSince.getTime(),
      );
      await queue();
      await claimWith(token).expect(409);
    });

    it('is deleted once the pool it came in by is deleted, leaving its runner on the Runners page with no pool to name', async () => {
      const token = tokenOf('u');
      const pool = (await create({ key: 'ephemeral', token }).expect(
        201,
      )) as Answer<Pool>;
      await heartbeat(token).expect(200);
      await queue();
      const claimed = (await claimWith(token).expect(200)) as Answer<Claim>;

      await http()
        .delete(`/api/v1/resources/runner-pools/${pool.body.id}`)
        .set(TEST_USER_HEADER, owner)
        .set('If-Match', `"${pool.body.version}"`)
        .expect(204);

      await eventually(async () => (await hostRow()) === null);
      const fleet = (await http()
        .get(`/api/workspaces/${workspaceId}/runners`)
        .set(TEST_USER_HEADER, owner)
        .expect(200)) as Answer<Fleet>;

      expect(fleet.body.hosts).toEqual([]);
      expect(fleet.body.runners).toEqual([
        expect.objectContaining({
          id: claimed.body.runnerId,
          source: { kind: 'pool', key: null, platform: null },
          hostId: HOST,
        }),
      ]);
    });

    it('rejects a heartbeat that does not add up', async () => {
      const token = tokenOf('m');
      await create({ key: 'ephemeral', token }).expect(201);

      for (const body of [
        {
          bootId: 'boot_1',
          name: 'build-box',
          release: '0.1.0',
          containerRuntime: 'docker',
          capacity: 0,
        },
        {
          bootId: 'boot_1',
          name: 'build-box',
          release: '0.1.0',
          containerRuntime: 'docker',
          capacity: 1,
          running: ['run-1', 'run-2'],
        },
        {
          bootId: 'boot_1',
          name: '',
          release: '0.1.0',
          containerRuntime: 'docker',
          capacity: 1,
        },
        {
          name: 'build-box',
          release: '0.1.0',
          containerRuntime: 'docker',
          capacity: 1,
        },
      ]) {
        await http()
          .put(`/api/hosts/${HOST}`)
          .set('Authorization', `Bearer ${token}`)
          .send(body)
          .expect(422);
      }

      expect(await hostRow()).toBeNull();
    });

    it('deregisters when it says it is stopping', async () => {
      const token = tokenOf('n');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token).expect(200);

      await http()
        .delete(`/api/hosts/${HOST}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      expect(await hostRow()).toBeNull();
    });

    it('shows on the Runners page, online, beside the runner with the lease on the work it claimed', async () => {
      const token = tokenOf('o');
      await create({ key: 'ephemeral', token }).expect(201);
      await heartbeat(token, HOST, []).expect(200);
      await queue();
      const claimed = (await claimWith(token).expect(200)) as Answer<Claim>;

      const fleet = (await http()
        .get(`/api/workspaces/${workspaceId}/runners`)
        .set(TEST_USER_HEADER, owner)
        .expect(200)) as Answer<Fleet>;

      expect(fleet.body).toEqual({
        hosts: [
          {
            id: HOST,
            name: 'build-box',
            source: { kind: 'pool', key: 'ephemeral', platform: null },
            release: '0.1.0',
            unavailableReason: null,
            containerRuntime: 'docker',
            capacity: 2,
            slotsTaken: 1,
            slotsOffered: 1,
            idleSandboxes: [],
            images: [
              {
                image: DEFAULT_IMAGE,
                digest: null,
                isDefault: true,
                release: null,
                harnesses: [{ id: 'dev', version: null }],
                unavailableReason: null,
              },
              {
                image: WIDGETS,
                digest: null,
                isDefault: false,
                release: null,
                harnesses: [{ id: 'dev', version: null }],
                unavailableReason: null,
              },
            ],
            firstHeartbeatAt: expect.any(String) as unknown,
            onlineSince: expect.any(String) as unknown,
            lastHeartbeatAt: expect.any(String) as unknown,
            online: true,
          },
        ],
        runners: [
          {
            id: claimed.body.runnerId,
            source: { kind: 'pool', key: 'ephemeral', platform: null },
            hostId: HOST,
            image: DEFAULT_IMAGE,
            harnesses: ['dev'],
            startedAt: expect.any(String) as unknown,
            lastHeartbeatAt: expect.any(String) as unknown,
          },
        ],
        readyToRun: true,
        platformPoolOn: false,
      });
    });
  });

  describe('a push pool', () => {
    it('provisions a runner for each run with a signed call, and reserves the run for it', async () => {
      const endpoint = await listening(() => 202);

      try {
        await create({
          key: 'sandboxes',
          labels: ['sandbox'],
          provision: { url: endpoint.url, secret: SECRET, secretVersion: 1 },
        }).expect(201);
        const runId = await queue([['sandbox']]);

        const call = firstOf(
          await eventually(async () =>
            endpoint.calls.length > 0 ? endpoint.calls : null,
          ),
        );
        const signed = `${String(call?.headers['webhook-id'])}.${String(call?.headers['webhook-timestamp'])}.${call?.body}`;
        const key = Buffer.from(SECRET.slice('whsec_'.length), 'base64');
        const sent = parsedAs<ProvisionCall>(call?.body ?? '{}');

        expect(call?.headers['webhook-signature']).toBe(
          `v1,${createHmac('sha256', key).update(signed).digest('base64')}`,
        );
        expect(sent.data).toMatchObject({
          runId,
          pool: 'sandboxes',
          labels: ['sandbox'],
          image: null,
        });

        const oneRun = sent.data.runner.token;
        await http()
          .post('/api/runners/register')
          .set('Authorization', `Bearer ${oneRun}`)
          .send({ harnesses: HARNESSES })
          .expect(201);
        const claimed = (await http()
          .post('/api/runners/claim')
          .set('Authorization', `Bearer ${oneRun}`)
          .expect(201)) as Answer<RunnerClaim>;

        expect(claimed.body.run.id).toBe(runId);
      } finally {
        endpoint.server.close();
      }
    });

    it('provisions nothing for a run with injected secrets, which only the egress of a host can inject', async () => {
      const endpoint = await listening(() => 202);

      try {
        await create({
          key: 'sandboxes',
          labels: ['sandbox'],
          provision: { url: endpoint.url, secret: SECRET, secretVersion: 1 },
        }).expect(201);
        const withSecrets = randomUUID();
        await db.insert(schema.run).values({
          ...requestedBySpec(withSecrets),
          id: withSecrets,
          workspaceId,
          harness: 'dev',
          state: 'queued',
          placement: [['sandbox']],
          spec: {
            command: { executable: 'sh', args: [] },
            briefing: 'do the thing',
            handover: { options: [], noteLimit: 0 },
            resume: {},
            injectedSecrets: ['LINEAR_API_KEY'],
          },
          injectsSecrets: true,
        });
        const plain = await queue([['sandbox']]);

        await eventually(async () =>
          endpoint.calls.some(
            (call) => parsedAs<ProvisionCall>(call.body).data.runId === plain,
          ),
        );

        expect(
          endpoint.calls.map(
            (call) => parsedAs<ProvisionCall>(call.body).data.runId,
          ),
        ).not.toContain(withSecrets);
        const [waiting] = await db
          .select({
            state: schema.run.state,
            reservedFor: schema.run.reservedFor,
          })
          .from(schema.run)
          .where(eq(schema.run.id, withSecrets));
        expect(waiting).toEqual({ state: 'queued', reservedFor: null });

        const wait = await eventually(async () =>
          firstOf(
            await db
              .select({ reason: schema.runWait.reason })
              .from(schema.runWait)
              .where(eq(schema.runWait.runId, withSecrets)),
          ),
        );
        expect(wait).toEqual({ reason: 'no-pool-matches' });
      } finally {
        endpoint.server.close();
      }
    });

    it('fails a run visibly, in its trace, when provision cannot be reached', async () => {
      const endpoint = await unreachable();

      try {
        await create({
          key: 'sandboxes',
          provision: { url: endpoint.url, secret: SECRET },
        }).expect(201);
        const runId = await queue();

        const failed = await eventually(async () => {
          await db
            .update(schema.run)
            .set({ nextProvisionAttemptAt: null })
            .where(
              and(eq(schema.run.id, runId), eq(schema.run.state, 'queued')),
            );

          const row = firstOf(
            await db.select().from(schema.run).where(eq(schema.run.id, runId)),
          );

          return row?.state === 'failed' ? row : null;
        }, 25_000);

        const steps = await eventually(async () => {
          const written = await db
            .select()
            .from(schema.runJournalEntry)
            .where(eq(schema.runJournalEntry.runId, runId));

          return written.length === 5 ? written : null;
        });

        expect(failed.detail).toContain('unreachable');
        expect(failed.provisionAttempts).toBe(5);
        expect(
          steps
            .map((each) => [
              each.type,
              parsedAs<{ readonly failure: string }>(
                Buffer.from(each.data ?? '', 'base64').toString('utf8'),
              ).failure,
              each.seq,
            ])
            .sort((a, b) => Number(b[2]) - Number(a[2])),
        ).toEqual(
          [0, 1, 2, 3, 4].map((back) => [
            'provision.failed',
            'unreachable',
            JournalSeq.firstControlPlane - back,
          ]),
        );
      } finally {
        endpoint.server.close();
      }
    }, 30_000);

    it('provisions a runner for a waiting check, hands it that check, and releases it once the check is reported', async () => {
      const endpoint = await listening(() => 202);

      try {
        await create({
          key: 'sandboxes',
          labels: ['sandbox'],
          provision: { url: endpoint.url, secret: SECRET, secretVersion: 1 },
        }).expect(201);
        const stackId = await awaitingCheck(db, workspaceId, [['sandbox']]);

        const call = firstOf(
          await eventually(async () =>
            endpoint.calls.length > 0 ? endpoint.calls : null,
          ),
        );
        const sent = parsedAs<ProvisionCall>(call?.body ?? '{}');

        expect(sent.data).toMatchObject({
          kind: 'check',
          stackId,
          labels: ['sandbox'],
        });
        expect(sent.data).not.toHaveProperty('taskId');

        const oneRun = sent.data.runner.token;
        await http()
          .post('/api/runners/register')
          .set('Authorization', `Bearer ${oneRun}`)
          .send({ harnesses: HARNESSES })
          .expect(201);
        const claimed = (await http()
          .post('/api/runners/claim')
          .set('Authorization', `Bearer ${oneRun}`)
          .expect(201)) as Answer<RunnerClaim>;

        expect(claimed.body).toMatchObject({
          kind: 'check',
          check: { stackId },
        });

        await http()
          .post(`/api/change-stacks/${stackId}/checks`)
          .set('Authorization', `Bearer ${oneRun}`)
          .send({
            skipped: { code: 'no-checkout', detail: 'nothing to lay out' },
          })
          .expect(204);
        await eventually(
          async () =>
            (
              await http()
                .get('/api/runners/harnesses')
                .set('Authorization', `Bearer ${oneRun}`)
            ).status === 401,
        );
      } finally {
        endpoint.server.close();
      }
    });

    it('skips a check no runner could be provisioned for, and says why', async () => {
      const endpoint = await unreachable();

      try {
        await create({
          key: 'sandboxes',
          provision: { url: endpoint.url, secret: SECRET },
        }).expect(201);
        const stackId = await awaitingCheck(db, workspaceId, []);

        const skipped = await eventually(async () => {
          await db
            .update(schema.stackCheck)
            .set({ nextProvisionAttemptAt: null })
            .where(
              and(
                eq(schema.stackCheck.stackId, stackId),
                eq(schema.stackCheck.status, 'waiting'),
              ),
            );

          const row = firstOf(
            await db
              .select()
              .from(schema.stackCheck)
              .where(eq(schema.stackCheck.stackId, stackId)),
          );

          return row?.status === 'skipped' ? row : null;
        }, 25_000);

        expect(skipped.provisionAttempts).toBe(5);
        expect(skipped.outcome?.skip).toMatchObject({
          code: 'provision-failed',
        });
        expect(skipped.outcome?.skip?.detail).toContain('unreachable');
        expect(await checkReadFor(skipped.runId)).toMatchObject({
          status: 'skipped',
          reason: expect.stringContaining(
            'Spotlight couldn’t provision a runner to check the layers.',
          ) as unknown,
        });
      } finally {
        endpoint.server.close();
      }
    }, 30_000);

    it('expires a check that no runner claimed within its hour, and releases the runner reserved for it', async () => {
      const stackId = await awaitingCheck(db, workspaceId, []);
      const reserved = randomUUID();
      await db.insert(schema.runner).values({
        id: reserved,
        workspaceId,
        poolId: randomUUID(),
        tokenHash: createHash('sha256').update(reserved).digest('hex'),
        claimBy: new Date(Date.now() + 60_000),
        startedAt: new Date(),
      });
      await db
        .update(schema.stackCheck)
        .set({
          waitingSince: new Date(Date.now() - 2 * 60 * 60_000),
          reservedFor: reserved,
          reservedPool: 'pool_1',
          reservedUntil: new Date(Date.now() + 60_000),
        })
        .where(eq(schema.stackCheck.stackId, stackId));

      const expired = await eventually(async () => {
        const row = firstOf(
          await db
            .select()
            .from(schema.stackCheck)
            .where(eq(schema.stackCheck.stackId, stackId)),
        );

        return row?.status === 'skipped' ? row : null;
      });

      expect(expired.reservedFor).toBeNull();
      expect(expired.outcome?.skip).toMatchObject({ code: 'queue-timeout' });
      expect(await checkReadFor(expired.runId)).toMatchObject({
        status: 'skipped',
        reason: 'No runner checked the layers in time.',
      });
      await eventually(
        async () =>
          (
            await db
              .select()
              .from(schema.runner)
              .where(eq(schema.runner.id, reserved))
          ).length === 0,
      );
    });
  });
});
