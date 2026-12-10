import type {
  BaseBuildOrder,
  BaseBuildReportInput,
  BaseBuildsPort,
  BaseBuildView,
  FetchingBaseBuild,
} from '@runners/application/ports/base-builds.port';
import type { CredentialSourceRef } from '@runners/application/ports/runner-authenticator.port';
import { reviseSandbox } from '@runners/application/services/sandbox-revisions';
import { warmPartOf } from '@runners/application/services/warm-sandboxes.service';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { BaseAlreadyBuiltError } from '@runners/domain/exceptions/base-already-built.error';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import {
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const viewOf = (sandbox: Sandbox, base: BaseBuild): BaseBuildView => ({
  id: sandbox.id.value,
  name: base.name.value,
  from: base.from?.value ?? null,
  state: base.state,
  error: base.error,
  timings: base.timings.toParts(),
});

export class BaseBuilds implements BaseBuildsPort {
  constructor(
    private readonly sandboxes: SandboxRepository,
    private readonly ids: IdGeneratorPort,
    private readonly logger: LoggerPort,
  ) {}

  async request(order: BaseBuildOrder, at: Date): Promise<BaseBuildView> {
    const workspaceId = WorkspaceId.of(order.warm.workspaceId);
    const name = SnapshotName.of(order.name);
    const store = WorkingCopyStoreName.of(order.store);
    const requested = Sandbox.orderBase({
      id: SandboxId.of(this.ids.generate()),
      workspaceId,
      warm: warmPartOf(order.warm),
      name,
      from: order.from === null ? null : SnapshotName.of(order.from),
      store,
      requester: CredentialSource.of(order.requester.kind, order.requester.id),
      repositories: order.repositories.map((each) => Repository.of(each)),
      at,
    });
    const base = requested.baseAt(at);

    if (base === null) {
      throw new InconsistentStateError(
        'sandbox',
        'was ordered to build a base and builds none',
      );
    }

    await this.endTimedOutBuildOf(workspaceId, name, store, at);
    await this.refuseBuiltBase(workspaceId, name, store, at);
    await this.sandboxes.add(requested);

    this.logger.info(
      {
        sandboxId: requested.id.value,
        workspaceId: order.warm.workspaceId,
        lineId: order.warm.lineId,
        base: order.name,
      },
      'Requested a base build',
    );

    return viewOf(requested, base);
  }

  async find(
    id: string,
    requester: CredentialSourceRef,
    at: Date,
  ): Promise<BaseBuildView | null> {
    const found = await this.ordered(id, requester);
    const base = found?.baseAt(at) ?? null;

    return found && base ? viewOf(found, base) : null;
  }

  async fetching(
    id: string,
    requester: CredentialSourceRef,
    at: Date,
  ): Promise<FetchingBaseBuild | null> {
    const found = await this.ordered(id, requester);
    const warm = found?.warm ?? null;
    const base = found?.base ?? null;

    return found && warm && base && found.fetchesForBaseAt(at)
      ? {
          workspaceId: found.workspaceId.value,
          lineId: warm.lineId.value,
          repositories: base.repositories.map((each) => each.value),
        }
      : null;
  }

  async report(
    id: string,
    requester: CredentialSourceRef,
    hostId: string,
    input: BaseBuildReportInput,
    at: Date,
  ): Promise<BaseBuildView | null> {
    const host = HostId.of(hostId);
    const found = await this.ordered(id, requester);

    if (!found?.takesBaseReportFrom(host)) {
      return null;
    }

    const report = BaseBuildReport.of({
      outcome: input.outcome,
      error: input.error,
      timings: BaseTimings.of(input.timings),
    });
    const ended = await reviseSandbox(this.sandboxes, found, (sandbox) =>
      sandbox.endBase(report, host, at),
    );
    const base = ended?.base ?? null;

    if (!ended || !base) {
      return null;
    }

    this.logger.info(
      {
        sandboxId: id,
        workspaceId: ended.workspaceId.value,
        base: base.name.value,
        outcome: base.state,
      },
      base.state === 'built' ? 'Built a base' : 'A base build failed',
    );

    return viewOf(ended, base);
  }

  private async endTimedOutBuildOf(
    workspaceId: WorkspaceId,
    name: SnapshotName,
    store: WorkingCopyStoreName,
    at: Date,
  ): Promise<void> {
    const building = await this.sandboxes.buildingBaseNamed(
      workspaceId,
      name,
      store,
    );

    if (!building) {
      return;
    }

    try {
      await reviseSandbox(this.sandboxes, building, (sandbox) =>
        sandbox.endedWhenBaseTimedOut(at),
      );
    } catch (error) {
      if (!(error instanceof SandboxVersionConflictError)) {
        throw error;
      }
    }
  }

  private async refuseBuiltBase(
    workspaceId: WorkspaceId,
    name: SnapshotName,
    store: WorkingCopyStoreName,
    at: Date,
  ): Promise<void> {
    const built = await this.sandboxes.basesBuiltAfter(
      workspaceId,
      name,
      store,
      BaseBuild.builtNamesHeldAfter(at),
    );

    if (built.some((each) => each.base?.holdsNameAt(name, store, at))) {
      throw new BaseAlreadyBuiltError(name.value, store.value);
    }
  }

  private async ordered(
    id: string,
    requester: CredentialSourceRef,
  ): Promise<Sandbox | null> {
    if (!SandboxId.isWellFormed(id)) {
      return null;
    }

    const found = await this.sandboxes.find(SandboxId.of(id));
    const source = CredentialSource.of(requester.kind, requester.id);

    return found?.base?.isOrderedBy(source) ? found : null;
  }
}
