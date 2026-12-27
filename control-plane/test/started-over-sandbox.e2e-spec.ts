import { randomUUID } from 'node:crypto';

import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { CryptoIdGenerator } from '@platform/ids/crypto-id.generator';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RandomTokenIssuer } from '@platform/tokens/random-token-issuer.service';
import { SandboxRetirement } from '@runners/application/services/sandbox-retirement.service';
import { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { theSandbox } from '@runners/domain/aggregates/sandbox.fake-spec';
import type { KeptServersRepository } from '@runners/domain/repositories/kept-servers.repository';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxDrainPolicy } from '@runners/domain/value-objects/sandbox-drain-policy.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { DrizzleSandboxPlacements } from '@runners/infrastructure/persistence/drizzle/readers/sandbox-placements.reader';
import { DrizzleKeptServersRepository } from '@runners/infrastructure/persistence/drizzle/repositories/kept-servers.repository';
import { DrizzleRunnerHostRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-host.repository';
import { DrizzleSandboxPortsRepository } from '@runners/infrastructure/persistence/drizzle/repositories/sandbox-ports.repository';
import { DrizzleSandboxRepository } from '@runners/infrastructure/persistence/drizzle/repositories/sandbox.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LetGoArchivesOfDeletedWork } from '@work/application/events/handlers/let-go-archives-of-deleted-work.handler';
import { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { workProjections } from '@work/presentation/events/work.projections';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';

const NOW = new Date('2026-01-02T03:04:05.000Z');
const AT = new Date(NOW.getTime() + 1_000);

const silent: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const clock: ClockPort = { now: () => AT, sleep: async () => {} };

let database: TestDatabase;
let context: DrizzleContext;
let sandboxes: DrizzleSandboxRepository;
let hosts: DrizzleRunnerHostRepository;
let service: Sandboxes;
let kept: DrizzleKeptServersRepository;
let servers: SandboxServers;

const serversWith = (repository: KeptServersRepository): SandboxServers =>
  new SandboxServers(
    service,
    sandboxes,
    new DrizzleSandboxPortsRepository(context, { dispatch: async () => {} }),
    repository,
    service,
    partial({}),
    context,
    clock,
    new Sha256ContentHash(),
  );

beforeAll(async () => {
  database = await openDatabase('started_over_sandbox');
  context = new DrizzleContext(database.db);

  const events = { dispatch: async () => {} };

  sandboxes = new DrizzleSandboxRepository(context, events);
  hosts = new DrizzleRunnerHostRepository(context, events);
  service = new Sandboxes(
    sandboxes,
    hosts,
    new DrizzleSandboxPlacements(context),
    SandboxDrainPolicy.of({
      graceMs: 10 * 60_000,
      attachedLimitMs: 12 * 60 * 60_000,
      warmAgeMs: 24 * 60 * 60_000,
    }),
    new CryptoIdGenerator(),
    new RandomTokenIssuer(),
    clock,
    silent,
    { of: async () => null, exists: async () => true },
    entriesApart(() => clock.now()).apart,
  );
  kept = new DrizzleKeptServersRepository(context, events);
  servers = serversWith(kept);
}, 60_000);

afterAll(async () => {
  await database.close();
});

// A task whose earlier run ended in its sandbox, which a person still has open in an editor.
const startedOverTask = async () => {
  const tag = randomUUID().replaceAll('-', '');
  const workspaceId = WorkspaceId.of(`ws_${tag}`);
  const taskId = TaskId.of(`task_${tag}`);
  const sandboxId = `sandbox_${tag}`;
  const earlierRun = RunId.of(`run_old_${tag}`);
  const host = RunnerHost.fromHeartbeat({
    id: HostId.of(`host_${tag}`),
    workspaceId,
    source: CredentialSource.ofId(PoolId.of(`pool_${tag}`)),
    bootId: BootId.of('boot_1'),
    report: HostReport.of({
      name: 'build-box',
      release: '0.9.0',
      containerRuntime: 'docker',
      capacity: 2,
      running: [],
      images: [
        {
          image: 'ghcr.io/acme/runner:main',
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [], version: '2.1.0' }],
        },
      ],
    }),
    sandboxes: SandboxReport.of({ sandboxes: [sandboxId], stopping: false }),
    at: NOW,
  });

  await hosts.add(host);
  await sandboxes.add(
    Sandbox.startForRun({
      id: SandboxId.of(sandboxId),
      workspaceId,
      key: SandboxKey.of(WorkRequesters.taskWorkingCopyKey(taskId)),
      host,
      tokenHash: TokenHash.of(new RandomTokenIssuer().hash(sandboxId)),
      workingCopies: null,
      runId: earlierRun,
      at: NOW,
    })
      .releaseRun(earlierRun, NOW)
      .holdAttached(LeaseHolder.editor(`conn_${tag}`), NOW),
  );

  const freshRun = {
    workspaceId: workspaceId.value,
    key: WorkRequesters.taskWorkingCopyKey(taskId),
    line: null,
    lineFingerprint: null,
    hostId: host.id.value,
    runId: `run_fresh_${tag}`,
    attempt: 1,
  };
  const projected = async () => {
    const event = new TaskStartedOver(taskId, workspaceId);

    for (const each of workProjections(
      new RetireTaskSandbox(
        partial<TaskRepository>({}),
        new SandboxRetirement(service, servers),
      ),
      new LetGoArchivesOfDeletedWork({ gone: async () => {} }),
    )) {
      if (each.matches(event)) {
        await each.project(event);
      }
    }
  };

  return { sandboxId, hostId: host.id.value, freshRun, projected };
};

const serverOn = (port: number) => ({
  port,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'server.js'],
  cwd: '/workspace',
  title: null,
  label: null,
});

const portsKeptFor = async (run: { workspaceId: string; key: string }) =>
  (await servers.serversIn(run.workspaceId, run.key)).map((each) => each.port);

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });

  return { open: () => open(), opened };
};

const aLockIsAwaited = () =>
  eventually(async () => {
    const { rows } = await database.db.execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
    );

    return rows.length > 0;
  });

describe('the sandbox of a task started over', () => {
  it('takes no fresh run of the task once the task is saved, also while a person has it open in an editor', async () => {
    const task = await startedOverTask();

    expect(
      await service.takingRuns(task.sandboxId, task.hostId),
    ).not.toBeNull();

    await context.inTransaction(() => task.projected());

    expect(await service.takingRuns(task.sandboxId, task.hostId)).toBeNull();
    expect(await service.holdInSandbox(task.sandboxId, task.freshRun, AT)).toBe(
      false,
    );
    expect((await sandboxes.find(SandboxId.of(task.sandboxId)))?.current).toBe(
      'draining',
    );
  });

  it('stays open for the task when the save rolls back', async () => {
    const task = await startedOverTask();

    await expect(
      context.inTransaction(async () => {
        await task.projected();
        throw new Error('The task changed since it was read.');
      }),
    ).rejects.toThrow('The task changed since it was read.');

    expect((await sandboxes.find(SandboxId.of(task.sandboxId)))?.current).toBe(
      'open',
    );
    expect(
      await service.takingRuns(task.sandboxId, task.hostId),
    ).not.toBeNull();
  });

  it('keeps the servers of its new sandbox when a report of the old one was still being written as the task started over', async () => {
    const task = await startedOverTask();
    const writes = gate();
    const goesOn = gate();
    await servers.keep(task.sandboxId, task.sandboxId, [serverOn(5173)]);

    const late = serversWith({
      find: (...key) => kept.find(...key),
      add: (list) => kept.add(list),
      save: async (list) => {
        writes.open();
        await goesOn.opened;
        await kept.save(list);
      },
      remove: (list) => kept.remove(list),
    }).keep(task.sandboxId, task.sandboxId, [serverOn(3000)]);
    await writes.opened;
    const anew = (async () => {
      await context.inTransaction(() => task.projected());
      const fresh = theSandbox(await service.holdForRun(task.freshRun, AT));
      await servers.keep(fresh.id, fresh.token, [serverOn(6006)]);
    })();
    await Promise.race([anew, aLockIsAwaited()]);
    goesOn.open();
    await Promise.all([late, anew]);

    expect(await portsKeptFor(task.freshRun)).toEqual([6006]);
  });

  it('keeps no server that the old one reports while the task that starts over is being saved', async () => {
    const task = await startedOverTask();
    const closed = gate();
    const commits = gate();

    const startedOver = context.inTransaction(async () => {
      await task.projected();
      closed.open();
      await commits.opened;
    });
    await closed.opened;
    const late = servers.keep(task.sandboxId, task.sandboxId, [serverOn(5173)]);
    await Promise.race([late, aLockIsAwaited()]);
    commits.open();
    await Promise.all([late, startedOver]);

    expect(await portsKeptFor(task.freshRun)).toEqual([]);
  });
});
