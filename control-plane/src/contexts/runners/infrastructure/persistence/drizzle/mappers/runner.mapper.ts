import {
  type ClaimedWork,
  Runner,
  type RunnerStage,
} from '@runners/domain/aggregates/runner.aggregate';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HarnessVersion } from '@runners/domain/value-objects/harness-version.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { InstalledHarness } from '@runners/domain/value-objects/installed-harness.vo';
import { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import {
  RUNNER_WORK_KINDS,
  RunnerWork,
} from '@runners/domain/value-objects/runner-work.vo';
import type { runner } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type RunnerRow = Omit<typeof runner.$inferSelect, 'workKind'> & {
  readonly workKind: string | null;
};

const credentialSourceOf = (row: RunnerRow): CredentialSource => {
  if (row.poolId !== null) {
    return CredentialSource.of('pool', row.poolId);
  }
  if (row.trustId !== null) {
    return CredentialSource.of('trust', row.trustId);
  }

  throw new InconsistentStateError(
    'runner',
    'came in through neither a pool nor a trust',
  );
};

// A runner that claimed its work before runners kept the claim time has no claimed_at. Its first heartbeat came with the claim, so that time stands in.
const claimedOf = (row: RunnerRow): ClaimedWork | null => {
  if (row.workKind === null) {
    return null;
  }

  if (row.workId === null) {
    throw new InconsistentStateError(
      'runner',
      'has a claim time without work, or work without a claim time',
    );
  }

  const kind = RUNNER_WORK_KINDS.find((each) => each === row.workKind);

  if (!kind) {
    throw new InconsistentStateError(
      'runner',
      `has a lease on work of an unknown kind (${row.workKind})`,
    );
  }

  return {
    work: RunnerWork.of(kind, row.workId),
    at: row.claimedAt ?? row.lastHeartbeatAt ?? row.startedAt,
  };
};

const stageOf = (row: RunnerRow): RunnerStage => {
  const claimed = claimedOf(row);

  if (row.endedAt !== null) {
    return { kind: 'ended', at: row.endedAt, claimed };
  }

  return claimed === null ? { kind: 'waiting' } : { kind: 'working', claimed };
};

export const toRunner = (row: RunnerRow): Runner =>
  Runner.rehydrate({
    id: RunnerId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    source: credentialSourceOf(row),
    platform: row.platform,
    hostId: row.hostId === null ? null : HostId.of(row.hostId),
    enters:
      row.entersSandboxId === null ? null : SandboxId.of(row.entersSandboxId),
    labels: RunnerLabels.of(row.labels),
    tokenHash: TokenHash.of(row.tokenHash),
    egressTokenHash:
      row.egressTokenHash === null ? null : TokenHash.of(row.egressTokenHash),
    proxyCredentialHash:
      row.proxyCredentialHash === null
        ? null
        : TokenHash.of(row.proxyCredentialHash),
    installed: row.harnesses.map((id) =>
      InstalledHarness.of(
        HarnessId.of(id),
        row.supportedModels[id].map(HarnessModel.of),
        row.harnessVersions[id]
          ? HarnessVersion.of(row.harnessVersions[id])
          : null,
      ),
    ),
    running:
      row.image === null
        ? null
        : RunningImage.of(RunnerImage.of(row.image), row.isDefault),
    stage: stageOf(row),
    claimBy: row.claimBy,
    startedAt: row.startedAt,
    lastHeartbeatAt: row.lastHeartbeatAt,
    egressRefusedAt: row.egressRefusedAt,
    version: row.version,
  });
