import {
  Sandbox,
  type SandboxPlacement,
  type SandboxStage,
} from '@runners/domain/aggregates/sandbox.aggregate';
import { SANDBOX_STATES } from '@runners/domain/lifecycles/sandbox.lifecycle';
import {
  BASE_BUILD_STATES,
  BaseBuild,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLease } from '@runners/domain/value-objects/sandbox-lease.vo';
import { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import type {
  SandboxBaseRecord,
  SandboxLeaseRecord,
  SandboxWarmRecord,
  sandbox,
} from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type SandboxRow = Omit<typeof sandbox.$inferSelect, 'state'> & {
  readonly state: string;
};

const stateOf = (row: SandboxRow) => {
  const state = SANDBOX_STATES.find((each) => each === row.state);

  if (!state) {
    throw new InconsistentStateError(
      'sandbox',
      `is in an unknown state (${row.state})`,
    );
  }

  return state;
};

const leaseOf = (record: SandboxLeaseRecord): SandboxLease =>
  SandboxLease.of(
    LeaseHolder.of(
      record.kind,
      record.holder,
      record.person !== undefined && record.port !== undefined
        ? { person: record.person, port: record.port }
        : null,
    ),
    new Date(record.renewedAt),
    record.attempt ?? null,
  );

const sourceOf = (row: SandboxRow): CredentialSource | null => {
  if (row.poolId !== null) {
    return CredentialSource.of('pool', row.poolId);
  }

  return row.trustId === null
    ? null
    : CredentialSource.of('trust', row.trustId);
};

const placementOf = (row: SandboxRow): SandboxPlacement | null => {
  const source = sourceOf(row);

  if (row.hostId === null && row.tokenHash === null && source === null) {
    return null;
  }

  if (row.hostId === null || row.tokenHash === null || source === null) {
    throw new InconsistentStateError(
      'sandbox',
      'has a host with no token or pool, or a token or pool with no host',
    );
  }

  return {
    hostId: HostId.of(row.hostId),
    source,
    tokenHash: TokenHash.of(row.tokenHash),
  };
};

const warmOf = (record: SandboxWarmRecord | null): WarmPart | null =>
  record
    ? WarmPart.of({
        lineId: LineId.of(record.lineId),
        placement: RunnerPlacement.ofLabelGroups(
          record.labelGroups,
          record.image === null ? null : RunnerImage.of(record.image),
        ).keeping(
          record.workingCopies
            ? WorkingCopyRequirement.fromParts(record.workingCopies)
            : WorkingCopyRequirement.spotlight(),
        ),
        checkouts: record.checkouts,
        fingerprint: record.fingerprint,
      })
    : null;

const baseOf = (record: SandboxBaseRecord | null): BaseBuild | null => {
  if (record === null) {
    return null;
  }

  const state = BASE_BUILD_STATES.find((each) => each === record.state);

  if (!state) {
    throw new InconsistentStateError(
      'sandbox',
      `builds a base in an unknown state (${record.state})`,
    );
  }

  return BaseBuild.rehydrate({
    name: SnapshotName.of(record.name),
    from: record.from === null ? null : SnapshotName.of(record.from),
    store: WorkingCopyStoreName.of(record.store),
    requester: CredentialSource.of(record.requester.kind, record.requester.id),
    state,
    error: record.error,
    timings: BaseTimings.of(record.timings),
    endedAt: record.endedAt === null ? null : new Date(record.endedAt),
  });
};

const goneAtMismatch = (): InconsistentStateError =>
  new InconsistentStateError(
    'sandbox',
    'has a time it was gone that does not match its state',
  );

const retiresOutsideOpen = (): InconsistentStateError =>
  new InconsistentStateError(
    'sandbox',
    'retires while it drains, is gone or has no key',
  );

const warmOutsideItsPlace = (): InconsistentStateError =>
  new InconsistentStateError(
    'sandbox',
    'is warm while it has a key, a lease or drains',
  );

const stageOf = (row: SandboxRow): SandboxStage => {
  const state = stateOf(row);
  const placement = placementOf(row);
  const warm = warmOf(row.warm);

  if (state === 'gone') {
    if (row.goneAt === null) {
      throw goneAtMismatch();
    }

    if (row.retiring) {
      throw retiresOutsideOpen();
    }

    return { kind: 'gone', at: row.goneAt, warm, placement };
  }

  if (row.goneAt !== null) {
    throw goneAtMismatch();
  }

  if (state === 'open') {
    if (warm === null) {
      return { kind: 'open', warm, retiring: row.retiring, placement };
    }

    if (row.retiring) {
      throw row.key === null ? retiresOutsideOpen() : warmOutsideItsPlace();
    }

    return { kind: 'open', warm, retiring: false, placement };
  }

  if (warm !== null) {
    throw warmOutsideItsPlace();
  }

  if (row.retiring) {
    throw retiresOutsideOpen();
  }

  if (placement === null) {
    throw new InconsistentStateError(
      'sandbox',
      'is draining or held by a run or an archive while no host started it',
    );
  }

  return { kind: 'draining', placement };
};

export const toSandbox = (row: SandboxRow): Sandbox =>
  Sandbox.rehydrate({
    id: SandboxId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    key: row.key === null ? null : SandboxKey.of(row.key),
    stage: stageOf(row),
    leases: row.leases.map(leaseOf),
    idleSince: row.idleSince,
    startedAt: row.startedAt,
    base: baseOf(row.base),
    version: row.version,
  });
