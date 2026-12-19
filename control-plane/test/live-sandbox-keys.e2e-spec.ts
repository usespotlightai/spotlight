import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RandomTokenIssuer } from '@platform/tokens/random-token-issuer.service';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { DrizzleSandboxPlacements } from '@runners/infrastructure/persistence/drizzle/readers/sandbox-placements.reader';
import { DrizzleRunnerHostRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-host.repository';
import { DrizzleSandboxRepository } from '@runners/infrastructure/persistence/drizzle/repositories/sandbox.repository';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-01-02T03:04:05.000Z');

const CUTOFF = RunnerHost.onlineCutoff(NOW);

let database: TestDatabase;
let placements: DrizzleSandboxPlacements;
let hosts: DrizzleRunnerHostRepository;
let sandboxes: DrizzleSandboxRepository;

beforeAll(async () => {
  database = await openDatabase('live_sandbox_keys');

  const context = new DrizzleContext(database.db);
  const events = { dispatch: async () => {} };

  placements = new DrizzleSandboxPlacements(context);
  hosts = new DrizzleRunnerHostRepository(context, events);
  sandboxes = new DrizzleSandboxRepository(context, events);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const aWorkspace = (): WorkspaceId =>
  WorkspaceId.of(`ws_${randomUUID().replaceAll('-', '')}`);

const hostIn = async (
  workspaceId: WorkspaceId,
  heardAt: Date,
): Promise<RunnerHost> => {
  const tag = randomUUID().replaceAll('-', '');
  const host = RunnerHost.fromHeartbeat({
    id: HostId.of(`host_${tag}`),
    workspaceId,
    source: CredentialSource.ofId(PoolId.of(`pool_${tag}`)),
    bootId: BootId.of('boot_1'),
    report: HostReport.of({
      name: 'build-box',
      release: '0.9.0',
      containerRuntime: 'docker',
      capacity: 4,
      running: [],
      images: [],
    }),
    sandboxes: SandboxReport.of({ sandboxes: [], stopping: false }),
    at: heardAt,
  });

  await hosts.add(host);

  return host;
};

const keyed = (workspaceId: WorkspaceId, key: string): Sandbox =>
  Sandbox.request({
    id: SandboxId.of(`sandbox_${randomUUID().replaceAll('-', '')}`),
    workspaceId,
    key: SandboxKey.of(key),
    at: NOW,
  });

const placedOn = (host: RunnerHost, sandbox: Sandbox): Sandbox =>
  sandbox.placeOn(
    host,
    TokenHash.of(new RandomTokenIssuer().hash(sandbox.id.value)),
    null,
    NOW,
  );

describe('the keys that live sandboxes hold', () => {
  it('names each key of a live sandbox on a host heard after the cutoff, once', async () => {
    const workspaceId = aWorkspace();
    const heard = await hostIn(workspaceId, NOW);
    const atCutoff = await hostIn(workspaceId, CUTOFF);

    await sandboxes.add(
      placedOn(heard, keyed(workspaceId, 'task-open')).drain(),
    );
    await sandboxes.add(placedOn(heard, keyed(workspaceId, 'task-open')));
    await sandboxes.add(
      placedOn(heard, keyed(workspaceId, 'task-draining')).drain(),
    );
    await sandboxes.add(
      placedOn(heard, keyed(workspaceId, 'task-gone')).lost(NOW),
    );
    await sandboxes.add(keyed(workspaceId, 'task-unplaced'));
    await sandboxes.add(placedOn(atCutoff, keyed(workspaceId, 'task-silent')));

    const keys = await placements.liveKeysOnHostsHeardAfter(
      workspaceId,
      CUTOFF,
    );

    expect(keys.map((each) => each.value).sort()).toEqual([
      'task-draining',
      'task-open',
    ]);
  });

  it('names no key of another workspace', async () => {
    const workspaceId = aWorkspace();
    const other = aWorkspace();
    const host = await hostIn(other, NOW);

    await sandboxes.add(placedOn(host, keyed(other, 'task-elsewhere')));

    await expect(
      placements.liveKeysOnHostsHeardAfter(workspaceId, CUTOFF),
    ).resolves.toEqual([]);
  });
});
