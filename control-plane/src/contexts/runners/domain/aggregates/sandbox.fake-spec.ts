import { createHash } from 'node:crypto';

import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import {
  aHostReport,
  aSandboxReport,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { SandboxKeyTakenError } from '@runners/domain/exceptions/sandbox-key-taken.error';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import { SandboxDrainPolicy } from '@runners/domain/value-objects/sandbox-drain-policy.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { type Mocked, vi } from 'vitest';

export const GRACE_MS = 10 * 60_000;

export const EDITOR_LIMIT_MS = 12 * 60 * 60_000;

export const tokenHashOf = (token: string): TokenHash =>
  TokenHash.of(createHash('sha256').update(token).digest('hex'));

export const sandboxTokens = (): TokenIssuer => {
  let issued = 0;

  return {
    issue: () => {
      const token = `sandbox-token-${++issued}`;
      return { token, hash: tokenHashOf(token).value };
    },
    hash: (token: string) => tokenHashOf(token).value,
  };
};

export const WARM_AGE_MS = 24 * 60 * 60_000;

export const DRAIN_POLICY = SandboxDrainPolicy.of({
  graceMs: GRACE_MS,
  attachedLimitMs: EDITOR_LIMIT_MS,
  warmAgeMs: WARM_AGE_MS,
});

const savedAs = (sandbox: Sandbox, version: number): Sandbox =>
  Sandbox.rehydrate({
    id: sandbox.id,
    workspaceId: sandbox.workspaceId,
    key: sandbox.key,
    stage: sandbox.stage,
    leases: sandbox.leases,
    idleSince: sandbox.idleSince,
    hostMissedSince: sandbox.hostMissedSince,
    startedAt: sandbox.startedAt,
    base: sandbox.base,
    version,
  });

export const SANDBOX_POOL = CredentialSource.ofId(PoolId.of('pool_1'));

export const aSandbox = (input: {
  id?: string;
  workspaceId: WorkspaceId;
  key?: string | null;
  hostId: HostId;
  source?: CredentialSource;
  runId?: string;
  attempt?: number;
  at: Date;
}): Sandbox =>
  Sandbox.startForRun({
    id: SandboxId.of(input.id ?? 'sandbox_1'),
    workspaceId: input.workspaceId,
    key: input.key === null ? null : SandboxKey.of(input.key ?? 'task-task_1'),
    host: RunnerHost.fromHeartbeat({
      id: input.hostId,
      workspaceId: input.workspaceId,
      source: input.source ?? SANDBOX_POOL,
      bootId: BootId.of('boot_1'),
      report: aHostReport(),
      sandboxes: aSandboxReport(),
      at: input.at,
    }),
    tokenHash: tokenHashOf(input.id ?? 'sandbox_1'),
    workingCopies: null,
    runId: RunId.of(input.runId ?? 'run_1'),
    attempt: input.attempt,
    at: input.at,
  });

export const aWarmSandboxOn = (host: RunnerHost, id: string): Sandbox =>
  Sandbox.requestWarm({
    id: SandboxId.of(id),
    workspaceId: host.workspaceId,
    warm: WarmPart.of({
      lineId: LineId.of('line_1'),
      placement: RunnerPlacement.anywhere(),
      checkouts: [{ path: 'widgets', setup: 'npm ci' }],
      fingerprint: 'fingerprint_1',
    }),
    at: host.lastHeartbeatAt,
  }).placeWarmOn(
    host,
    RunnerOffer.none(),
    tokenHashOf(id),
    null,
    host.lastHeartbeatAt,
  );

interface StoredSandboxes {
  readonly stored: Map<string, Sandbox>;
  readonly sandboxes: Mocked<SandboxRepository>;
  readonly placements: Mocked<SandboxPlacementsPort>;
}

export const storedSandboxes = (
  input: {
    silentHosts?: () => readonly string[];
    storedAs?: (sandbox: Sandbox) => Sandbox;
  } = {},
  ...known: Sandbox[]
): StoredSandboxes => {
  const storedAs = input.storedAs ?? ((sandbox: Sandbox) => sandbox);
  const stored = new Map(known.map((each) => [each.id.value, each]));
  const all = () => [...stored.values()];

  const sandboxes = {
    add: vi.fn(async (added: Sandbox) => {
      const addedKey = added.key;
      const keyTaken =
        addedKey !== null &&
        all().some(
          (each) =>
            each.isOpen &&
            each.workspaceId.equals(added.workspaceId) &&
            each.key?.equals(addedKey) === true,
        );

      if (stored.has(added.id.value) || keyTaken) {
        throw new SandboxVersionConflictError(added.id.value);
      }
      stored.set(added.id.value, storedAs(savedAs(added, added.version)));
    }),
    save: vi.fn(async (saved: Sandbox) => {
      if (stored.get(saved.id.value)?.version !== saved.version) {
        throw new SandboxVersionConflictError(saved.id.value);
      }
      const savedKey = saved.key;
      if (
        saved.isOpen &&
        savedKey !== null &&
        all().some(
          (each) =>
            !each.id.equals(saved.id) &&
            each.isOpen &&
            each.workspaceId.equals(saved.workspaceId) &&
            each.key?.equals(savedKey) === true,
        )
      ) {
        throw new SandboxKeyTakenError(saved.id.value);
      }
      stored.set(saved.id.value, storedAs(savedAs(saved, saved.version + 1)));
    }),
    find: vi.fn(async (id: SandboxId) => stored.get(id.value) ?? null),
    findToKeepServers: vi.fn(
      async (id: SandboxId) => stored.get(id.value) ?? null,
    ),
    openFor: vi.fn(
      async (workspaceId: WorkspaceId, key: SandboxKey) =>
        all().find(
          (each) =>
            each.isOpen &&
            each.workspaceId.equals(workspaceId) &&
            each.key?.equals(key) === true,
        ) ?? null,
    ),
    liveByTokenHash: vi.fn(
      async (hash: TokenHash) =>
        all().find(
          (each) => each.isLive && each.tokenHash?.equals(hash) === true,
        ) ?? null,
    ),
    requestedIn: vi.fn(async (workspaceId: WorkspaceId, limit: number) =>
      all()
        .filter(
          (each) =>
            each.isRequested &&
            each.key !== null &&
            each.workspaceId.equals(workspaceId),
        )
        .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
        .slice(0, limit),
    ),
    liveOn: vi.fn(async (hostId: HostId) =>
      all().filter(
        (each) => each.isLive && each.hostId?.equals(hostId) === true,
      ),
    ),
    openWarm: vi.fn(async () => all().filter((each) => each.isWarm)),
    openWarmIn: vi.fn(async (workspaceId: WorkspaceId) =>
      all().filter(
        (each) => each.isWarm && each.workspaceId.equals(workspaceId),
      ),
    ),
    lostWarmSince: vi.fn(async (cutoff: Date) =>
      all().filter(
        (each) =>
          each.warm !== null &&
          each.current === 'gone' &&
          each.goneAt !== null &&
          each.goneAt >= cutoff,
      ),
    ),
    buildingBaseNamed: vi.fn(
      async (
        workspaceId: WorkspaceId,
        name: SnapshotName,
        store: WorkingCopyStoreName,
      ) =>
        all().find(
          (each) =>
            each.workspaceId.equals(workspaceId) &&
            (each.base?.builds(name, store) ?? false),
        ) ?? null,
    ),
    basesBuiltAfter: vi.fn(
      async (
        workspaceId: WorkspaceId,
        name: SnapshotName,
        store: WorkingCopyStoreName,
        cutoff: Date,
      ) =>
        all().filter((each) => {
          const endedAt = each.base?.endedAt ?? null;

          return (
            each.workspaceId.equals(workspaceId) &&
            each.base?.state === 'built' &&
            endedAt !== null &&
            endedAt > cutoff &&
            each.base.name.equals(name) &&
            each.base.store.equals(store)
          );
        }),
    ),
    holdingRun: vi.fn(async (runId: RunId) =>
      all().filter((each) => each.isLive && each.holdsRun(runId)),
    ),
    idleSince: vi.fn(async (cutoff: Date) =>
      all().filter(
        (each) =>
          each.isOpen && each.idleSince !== null && each.idleSince <= cutoff,
      ),
    ),
    retiring: vi.fn(async () =>
      all().filter((each) => each.isOpen && each.isRetiring),
    ),
    withArchiveLeaseRenewedBefore: vi.fn(async (cutoff: Date) =>
      all().filter(
        (each) =>
          each.isLive &&
          each.leases.some(
            (lease) => lease.isForArchive && lease.renewedAt <= cutoff,
          ),
      ),
    ),
    purgeGoneBefore: vi.fn(async (cutoff: Date, max: number) => {
      const expired = all()
        .filter((each) => each.goneAt !== null && each.goneAt <= cutoff)
        .slice(0, max);

      for (const each of expired) {
        stored.delete(each.id.value);
      }

      return expired.length;
    }),
    remove: vi.fn(async (removed: Sandbox) => {
      if (stored.get(removed.id.value)?.version !== removed.version) {
        throw new SandboxVersionConflictError(removed.id.value);
      }
      stored.delete(removed.id.value);
    }),
  } satisfies SandboxRepository;

  const placements = {
    idleInPool: vi.fn(async (poolId: PoolId) =>
      all()
        .filter(
          (each) =>
            each.isLive &&
            each.isIdle &&
            each.source?.poolId?.equals(poolId) === true,
        )
        .map((each) => each.id),
    ),
    unreportedStartedBefore: vi.fn(async (cutoff: Date) =>
      all()
        .filter(
          (each) => each.isLive && each.isPlaced && each.startedAt <= cutoff,
        )
        .map((each) => each.id),
    ),
    liveOnHostsMissedOrSilentSince: vi.fn(async () => {
      const silent = input.silentHosts?.() ?? [];
      return all()
        .filter(
          (each) =>
            each.isLive &&
            each.hostId !== null &&
            (each.hostMissedSince !== null ||
              silent.includes(each.hostId.value)),
        )
        .map((each) => each.id);
    }),
    liveKeysOnHostsHeardAfter: vi.fn(async (workspaceId: WorkspaceId) => {
      const silent = input.silentHosts?.() ?? [];
      return [
        ...new Map(
          all()
            .filter(
              (each) =>
                each.isLive &&
                each.workspaceId.equals(workspaceId) &&
                each.hostId !== null &&
                !silent.includes(each.hostId.value),
            )
            .flatMap((each) => (each.key ? [each.key] : []))
            .map((key) => [key.value, key] as const),
        ).values(),
      ];
    }),
  } satisfies SandboxPlacementsPort;

  return { stored, sandboxes, placements };
};

// What a run that has to get one was given.
export const theSandbox = <T>(given: T | null): T => {
  if (given === null) {
    throw new Error('the run got no sandbox');
  }

  return given;
};
