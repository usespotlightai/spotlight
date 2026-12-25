import { randomUUID } from 'node:crypto';

import { ReviewWorkAccess } from '@change-review/application/services/review-work-access.service';
import { PushDiff } from '@change-review/domain/aggregates/push-diff.aggregate';
import { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { StackCheckVersionConflictError } from '@change-review/domain/exceptions/stack-check-version-conflict.error';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import { DrizzleChangeStackReader } from '@change-review/infrastructure/persistence/drizzle/repositories/change-stack.reader';
import { DrizzlePushDiffRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/push-diff.repository';
import { DrizzleStackCheckRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/stack-check.repository';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { RunClaims } from '@runs/application/services/run-claims.service';
import { RunnerSource } from '@runs/domain/value-objects/runner-source.vo';
import { BuiltInHarnesses } from '@runs/infrastructure/harnesses/built-in-harnesses';
import { DrizzleExclusiveClaimLocks } from '@runs/infrastructure/persistence/drizzle/exclusive-claim-locks';
import { DrizzleRunWaits } from '@runs/infrastructure/persistence/drizzle/ledgers/run-waits.ledger';
import { DrizzleHarnessHoldRepository } from '@runs/infrastructure/persistence/drizzle/repositories/harness-hold.repository';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { DrizzleWorkingCopyArchiveRepository } from '@runs/infrastructure/persistence/drizzle/repositories/working-copy-archive.repository';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec, requestedByTask } from './support/runs';
import * as schema from './support/schema';

const NOW = new Date('2026-01-02T03:04:05.000Z');

let database: TestDatabase;
let db: DrizzleDatabase;
let runs: DrizzleRunRepository;
let claims: RunClaims;
let checks: DrizzleStackCheckRepository;
const telemetry = telemetryInMemory();

beforeAll(async () => {
  database = await openDatabase('runner_claim');
  db = database.db;
  runs = new DrizzleRunRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
  claims = new RunClaims(
    runs,
    telemetry,
    { linkActiveSpanTo: async () => {} },
    new DrizzleExclusiveClaimLocks(new DrizzleContext(db)),
    new DrizzleWorkingCopyArchiveRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    }),
    new DrizzleRunWaits(new DrizzleContext(db)),
    new HarnessHolds(
      new DrizzleHarnessHoldRepository(new DrizzleContext(db)),
      new BuiltInHarnesses(),
      { now: () => new Date(), sleep: async () => {} },
    ),
    {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    },
    partial<HeldHarnessKeys>({ of: async () => [] }),
  );
  checks = new DrizzleStackCheckRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const queue = async (workspaceId: string, placement: string[][] = []) => {
  const id = randomUUID();

  await db.insert(schema.run).values({
    id,
    workspaceId,
    harness: 'dev',
    state: 'queued',
    placement,
    ...requestedBySpec(id),
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });

  return id;
};

const claimant = (
  workspaceId: string,
  labels = ['runner-1'],
  claims: 'any' | 'reserved' = 'any',
  runner = RunnerId.of(randomUUID()),
) => ({
  runner,
  workspaceId: WorkspaceId.of(workspaceId),
  harnesses: [HarnessId.of('dev')],
  offer: RunnerOffer.of(labels),
  claims,
  source: null,
});

const reserve = async (runId: string, runner: RunnerId, until: Date) => {
  await db
    .update(schema.run)
    .set({
      reservedFor: runner.value,
      reservedPool: 'pool_1',
      reservedUntil: until,
    })
    .where(eq(schema.run.id, runId));
};

const dueForCheck = async (
  by: {
    readonly workspaceId: WorkspaceId;
    readonly runner: RunnerId;
    readonly offer: RunnerOffer;
  },
  now: Date,
): Promise<StackCheck | null> =>
  (await checks.waitingIn(by.workspaceId)).find((each) =>
    each.claimableBy(by.runner, by.offer, now),
  ) ?? null;

const reservedTo = async (
  runner: RunnerId,
  now: Date,
): Promise<StackCheck | null> =>
  (await checks.reservedFor(runner)).find(
    (each) => each.reservation?.isActiveAt(now) === true,
  ) ?? null;

const awaitingCheck = async (workspaceId: string, placement: string[][]) => {
  const stackId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.changeStack).values({
    id: stackId,
    runId,
    repositoryOwner: 'acme',
    workspaceId,
    teamId: 'team_checked',
    trial: false,
    cohorts: [],
    checkPlacement: [],
    redrafting: false,
    removedLayers: [],
    pendingJob: false,
    jobAttempts: 0,
    version: 0,
    state: 'ready',
    files: [],
    facts: { hunks: [], links: [], imports: [] },
    usage: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costs: [],
      unpriced: 0,
    },
    startedAt: NOW,
  });
  await db.insert(schema.stackCheck).values({
    stackId,
    recheck: false,
    runId,
    workspaceId,
    teamId: 'team_checked',
    trial: false,
    command: 'npm test',
    placement,
    status: 'waiting',
    entries: [],
    redraftCount: 0,
    attempts: 0,
    provisionAttempts: 0,
    waitingSince: NOW,
    stackStartedAt: NOW,
    version: 0,
  });

  return stackId;
};

describe('claiming a run', () => {
  it('never hands a runner a run queued in another workspace', async () => {
    await queue('ws_theirs');

    await expect(claims.next(claimant('ws_mine'), NOW)).resolves.toBeNull();
  });

  it('leases one run of an exclusive requester to one runner, however many claim at once', async () => {
    const workspaceId = `ws_${randomUUID()}`;
    const taskId = randomUUID();

    for (const id of [randomUUID(), randomUUID()]) {
      await db.insert(schema.run).values({
        id,
        workspaceId,
        harness: 'dev',
        state: 'queued',
        placement: [['runner-1']],
        ...requestedByTask(taskId),
        spec: {
          command: { executable: 'sh', args: [] },
          briefing: 'do the thing',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        },
      });
    }

    const claimed = await Promise.all([
      claims.next(claimant(workspaceId), NOW),
      claims.next(claimant(workspaceId), NOW),
    ]);

    expect(claimed.filter((each) => each !== null)).toHaveLength(1);
  });

  it('hands a runner a run queued in its own workspace', async () => {
    const mine = await queue('ws_own');

    const claimed = await claims.next(claimant('ws_own'), NOW);

    expect(claimed?.id.value).toBe(mine);
  });

  it('keeps the pool its runner came in through, after the claim and when read again', async () => {
    const mine = await queue('ws_source');
    const platform = RunnerSource.of({
      kind: 'pool',
      key: 'spotlight',
      platform: true,
    });

    await claims.next({ ...claimant('ws_source'), source: platform }, NOW);

    expect((await runs.findById(RunId.of(mine)))?.ranOn).toEqual(platform);
  });

  it('measures how long the run waited, by its kind and without its id', async () => {
    const mine = await queue('ws_waited');
    await db
      .update(schema.run)
      .set({ queuedAt: new Date(NOW.getTime() - 90_000) })
      .where(eq(schema.run.id, mine));

    await claims.next(claimant('ws_waited'), NOW);

    expect(telemetry.measured[telemetry.measured.length - 1]).toEqual({
      metric: 'spotlight.runs.claim_wait_seconds',
      value: 90,
      attributes: { 'spotlight.run.kind': 'spec' },
    });
  });
});

describe('claiming a requeued run', () => {
  it('hands out another waiting run while a requeued one waits out its back-off, and counts the requeue without a new attempt', async () => {
    const workspaceId = randomUUID();
    const first = await queue(workspaceId);
    const runner = RunnerId.of(randomUUID());

    const claimed = await claims.next(
      claimant(workspaceId, ['runner-1'], 'any', runner),
      NOW,
    );
    expect(claimed?.id.value).toBe(first);
    const stored = await runs.findById(present(claimed).id);
    await runs.save(
      present(stored).requeue(runner, NOW, 'connect ECONNREFUSED'),
    );
    const other = await queue(workspaceId);

    expect((await claims.next(claimant(workspaceId), NOW))?.id.value).toBe(
      other,
    );
    expect(await claims.next(claimant(workspaceId), NOW)).toBeNull();

    const again = await claims.next(
      claimant(workspaceId),
      new Date(NOW.getTime() + 5_000),
    );
    expect(again?.id.value).toBe(first);
    expect(again?.attempt.number).toBe(1);
    expect(again?.requeueCount.count).toBe(1);
  });
});

describe('claiming placed work', () => {
  it('hands a run placed by several lines only to a runner every one of them matches', async () => {
    const placed = await queue('ws_placed', [['vpc-a', 'build-1'], ['gpu']]);

    await expect(
      claims.next(claimant('ws_placed', ['vpc-a']), NOW),
    ).resolves.toBeNull();
    await expect(
      claims.next(claimant('ws_placed', ['gpu']), NOW),
    ).resolves.toBeNull();

    const claimed = await claims.next(
      claimant('ws_placed', ['build-1', 'gpu']),
      NOW,
    );

    expect(claimed?.id.value).toBe(placed);
  });

  it('offers a check placed on a label only to a runner that carries it', async () => {
    const placed = await awaitingCheck('ws_checked', [['vpc-internal']]);
    const by = (labels: string[]) => ({
      workspaceId: WorkspaceId.of('ws_checked'),
      runner: RunnerId.of(randomUUID()),
      offer: RunnerOffer.of(labels),
    });

    await expect(dueForCheck(by(['laptop']), NOW)).resolves.toBeNull();

    const due = await dueForCheck(by(['laptop', 'vpc-internal']), NOW);

    expect(due?.stackId.value).toBe(placed);
    expect(due?.request.placement.labelGroups).toEqual([['vpc-internal']]);
  });
});
describe('claiming a run reserved for a provisioned runner', () => {
  const LATER = new Date(NOW.getTime() + 60_000);

  it('hands it only to the runner it was reserved for, while the reservation is active', async () => {
    const workspaceId = randomUUID();
    const provisioned = RunnerId.of(randomUUID());
    const runId = await queue(workspaceId);
    await reserve(runId, provisioned, LATER);

    expect(await claims.next(claimant(workspaceId), NOW)).toBeNull();

    const claimed = await claims.next(
      claimant(workspaceId, ['runner-1'], 'reserved', provisioned),
      NOW,
    );

    expect(claimed?.id.value).toBe(runId);
    expect(claimed?.reservation).toBeNull();
  });

  it('lets any runner claim it once the reservation has expired', async () => {
    const workspaceId = randomUUID();
    const runId = await queue(workspaceId);
    await reserve(runId, RunnerId.of(randomUUID()), NOW);

    expect((await claims.next(claimant(workspaceId), LATER))?.id.value).toBe(
      runId,
    );
  });

  it('gives a provisioned runner nothing but its own reservation', async () => {
    const workspaceId = randomUUID();
    await queue(workspaceId);

    expect(
      await claims.next(claimant(workspaceId, ['runner-1'], 'reserved'), NOW),
    ).toBeNull();
  });
});
describe('claiming a check reserved for a provisioned runner', () => {
  const LATER = new Date(NOW.getTime() + 60_000);

  const reserveCheck = async (
    stackId: string,
    runner: RunnerId,
    until: Date,
  ) => {
    await db
      .update(schema.stackCheck)
      .set({
        reservedFor: runner.value,
        reservedPool: 'pool_1',
        reservedUntil: until,
      })
      .where(eq(schema.stackCheck.stackId, stackId));
  };

  const by = (workspaceId: string, runner = RunnerId.of(randomUUID())) => ({
    workspaceId: WorkspaceId.of(workspaceId),
    runner,
    offer: RunnerOffer.none(),
  });

  it('hides it from every other runner while the reservation is active', async () => {
    const provisioned = RunnerId.of(randomUUID());
    const workspaceId = randomUUID();
    const stackId = await awaitingCheck(workspaceId, []);
    await reserveCheck(stackId, provisioned, LATER);

    await expect(dueForCheck(by(workspaceId), NOW)).resolves.toBeNull();
    expect((await reservedTo(provisioned, NOW))?.stackId.value).toBe(stackId);
    expect(
      (await dueForCheck(by(workspaceId, provisioned), NOW))?.stackId.value,
    ).toBe(stackId);
  });

  it('lets any runner claim it once the reservation has expired', async () => {
    const workspaceId = randomUUID();
    const stackId = await awaitingCheck(workspaceId, []);
    await reserveCheck(stackId, RunnerId.of(randomUUID()), NOW);

    expect((await dueForCheck(by(workspaceId), LATER))?.stackId.value).toBe(
      stackId,
    );
  });
});
const withStack = async (check: StackCheck): Promise<StackCheck> => {
  await db.insert(schema.changeStack).values({
    id: check.stackId.value,
    runId: randomUUID(),
    repositoryOwner: 'acme',
    workspaceId: check.workspaceId.value,
    taskId: check.taskId?.value ?? null,
    teamId: check.teamId?.value ?? null,
    trial: false,
    cohorts: [],
    checkPlacement: [],
    redrafting: false,
    removedLayers: [],
    pendingJob: false,
    jobAttempts: 0,
    version: 0,
    state: 'ready',
    files: [],
    facts: { hunks: [], links: [], imports: [] },
    usage: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costs: [],
      unpriced: 0,
    },
    startedAt: NOW,
  });

  return check;
};

describe('deleting the checks of a deleted task', () => {
  const dispatched: DomainEvent[] = [];
  const deleting = () =>
    new DrizzleStackCheckRepository(new DrizzleContext(db), {
      dispatch: async (events) => {
        dispatched.push(...events);
      },
    });

  const begun = (taskId: TaskId) =>
    StackCheck.begin({
      stackId: ChangeStackId.of(randomUUID()),
      runId: RunId.of(randomUUID()),
      taskId,
      teamId: null,
      trial: false,
      workspaceId: WorkspaceId.of(randomUUID()),
      request: CheckRequest.of('npm test', null),
      stack: RepositoryStack.of({ repository: null, startedAt: NOW }),
      entries: [],
      now: NOW,
    });

  it('finds every check of the task and removes each, and releases its reserved runner', async () => {
    const repository = deleting();
    const task = TaskId.of(randomUUID());
    const runner = RunnerId.of(randomUUID());
    const reserved = begun(task).reservedFor(runner, PoolId.of('pool_1'), NOW);
    const other = begun(TaskId.of(randomUUID()));
    await repository.add(await withStack(reserved));
    await repository.add(await withStack(other));

    const found = await repository.ofTask(task);
    const check = firstOf(found);

    expect(found).toHaveLength(1);
    if (!check) {
      throw new Error('the task’s check was not found');
    }
    expect(check.stackId).toEqual(reserved.stackId);
    expect(check.taskId).toEqual(task);

    await repository.remove(check.delete(NOW));

    await expect(repository.ofTask(task)).resolves.toEqual([]);
    await expect(
      repository.find(StackCheckId.first(other.stackId)),
    ).resolves.not.toBeNull();
    expect(dispatched.map((each) => each.kind)).toContain(
      'stack-check.reservation-dropped',
    );
  });

  it('does not remove a check that changed since it was read', async () => {
    const repository = deleting();
    const task = TaskId.of(randomUUID());
    await repository.add(await withStack(begun(task)));
    const stale = firstOf(await repository.ofTask(task));
    if (!stale) {
      throw new Error('the task’s check was not found');
    }
    await repository.save(
      stale.reservedFor(RunnerId.of(randomUUID()), PoolId.of('pool_1'), NOW),
    );

    await expect(repository.remove(stale.delete(NOW))).rejects.toThrow(
      StackCheckVersionConflictError,
    );
  });
});

describe('a runner reaching git for the work it leases', () => {
  const checkOf = (runId: RunId) =>
    StackCheck.begin({
      stackId: ChangeStackId.of(randomUUID()),
      runId,
      taskId: null,
      teamId: TeamId.of('team_checked'),
      trial: false,
      workspaceId: WorkspaceId.of(randomUUID()),
      request: CheckRequest.of('npm test', null),
      stack: RepositoryStack.of({ repository: null, startedAt: NOW }),
      entries: [],
      now: NOW,
    });

  const diffs = () =>
    new DrizzlePushDiffRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });

  const stacks = () => new DrizzleChangeStackReader(new DrizzleContext(db));

  const sha = (digit: string) => present(CommitSha.parsed(digit.repeat(40)));

  it('leases the check of a stack only while its lease runs and only to the runner that claimed it', async () => {
    const runId = RunId.of(randomUUID());
    const runner = RunnerId.of(randomUUID());
    const waiting = checkOf(runId);
    const other = checkOf(RunId.of(randomUUID()));
    await checks.add(await withStack(waiting));
    await checks.add(await withStack(other));
    const claimed = waiting.claimedFor(runner, RunnerOffer.none(), NOW);
    await checks.save(claimed);
    const access = new ReviewWorkAccess(checks, stacks(), diffs());
    const expired = new Date(
      (claimed.claim.leaseExpiresAt?.getTime() ?? 0) + 1,
    );

    await expect(
      access.leasedWork(
        { kind: 'check', id: waiting.stackId.value },
        runner,
        NOW,
      ),
    ).resolves.toEqual({ runId, taskId: null, repository: null });
    await expect(
      access.leasedWork(
        { kind: 'check', id: waiting.stackId.value },
        RunnerId.of(randomUUID()),
        NOW,
      ),
    ).resolves.toBeNull();
    await expect(
      access.leasedWork(
        { kind: 'check', id: other.stackId.value },
        runner,
        NOW,
      ),
    ).resolves.toBeNull();
    await expect(
      access.leasedWork(
        { kind: 'check', id: waiting.stackId.value },
        runner,
        expired,
      ),
    ).resolves.toBeNull();
  });

  it('leases a push diff to the runner that claimed it, for the task it belongs to', async () => {
    const repository = diffs();
    const runner = RunnerId.of(randomUUID());
    const taskId = TaskId.of(randomUUID());
    const diff = PushDiff.record({
      id: PushDiffId.of(randomUUID()),
      workspaceId: WorkspaceId.of(randomUUID()),
      taskId,
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
      push: {
        head: sha('b'),
        baseTip: sha('a'),
        pushedBy: Pusher.of('octocat'),
        pushedAt: NOW,
      },
      placement: RunnerPlacement.anywhere(),
      now: NOW,
    });
    await repository.add(diff);
    const claimed = diff.claimedFor(runner, RunnerOffer.none(), NOW);
    await repository.save(claimed);
    const access = new ReviewWorkAccess(checks, stacks(), repository);
    const expired = new Date(
      (claimed.claim.leaseExpiresAt?.getTime() ?? 0) + 1,
    );

    await expect(
      access.leasedWork({ kind: 'diff', id: diff.id.value }, runner, NOW),
    ).resolves.toEqual({ runId: null, taskId, repository: 'widgets' });
    await expect(
      access.leasedWork(
        { kind: 'diff', id: diff.id.value },
        RunnerId.of(randomUUID()),
        NOW,
      ),
    ).resolves.toBeNull();
    await expect(
      access.leasedWork({ kind: 'diff', id: diff.id.value }, runner, expired),
    ).resolves.toBeNull();
    await expect(
      access.leasedWork({ kind: 'check', id: diff.id.value }, runner, NOW),
    ).resolves.toBeNull();
  });
});
