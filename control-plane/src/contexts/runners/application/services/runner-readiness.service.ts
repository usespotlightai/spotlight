import type { PlatformSetup } from '@runners/application/ports/platform-setup.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import {
  type PlatformProvisioning,
  type WorkspaceRunnerFacts,
  WorkspaceReadiness,
} from '@runners/domain/services/workspace-readiness';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunnerReadiness implements RunnerReadinessPort {
  private readonly platform: PlatformProvisioning;

  constructor(
    private readonly pools: RunnerPoolRepository,
    private readonly hosts: RunnerHostRepository,
    private readonly trusts: RunnerTrustRepository,
    private readonly clock: ClockPort,
    private readonly setup: Pick<
      PlatformSetup,
      | 'platformPoolSet'
      | 'platformPoolStartsDisabled'
      | 'platformPoolStartsAllowingSecrets'
      | 'platformPoolEgressSet'
      | 'platformPoolSelfService'
      | 'platformEgressSet'
    >,
  ) {
    this.platform = {
      poolSet: setup.platformPoolSet,
      poolStartsDisabled: setup.platformPoolStartsDisabled,
      poolStartsAllowingSecrets: setup.platformPoolStartsAllowingSecrets,
      poolEgressSet: setup.platformPoolEgressSet,
      egressSet: setup.platformEgressSet,
    };
  }

  async readyToRun(workspaceId: WorkspaceId): Promise<boolean> {
    return WorkspaceReadiness.readyToRun(await this.factsOf(workspaceId));
  }

  async hasPlatformRunners(workspaceId: WorkspaceId): Promise<boolean> {
    return WorkspaceReadiness.hasPlatformRunners({
      pools: await this.pools.inWorkspace(workspaceId),
      platform: this.platform,
    });
  }

  async platformPoolInjectsSecrets(workspaceId: WorkspaceId): Promise<boolean> {
    return WorkspaceReadiness.platformPoolInjectsSecrets({
      pools: await this.pools.inWorkspace(workspaceId),
      platform: this.platform,
    });
  }

  platformPoolSelfService(): boolean {
    return this.setup.platformPoolSelfService;
  }

  async secretsWaitForTheOperator(workspaceId: WorkspaceId): Promise<boolean> {
    // One after the other, as in factsOf.
    const pools = await this.pools.inWorkspace(workspaceId);
    const trusts = await this.trusts.inWorkspace(workspaceId);

    return WorkspaceReadiness.secretsWaitForTheOperator({
      pools,
      trusts,
      platform: this.platform,
    });
  }

  async hostCapacity(workspaceId: WorkspaceId): Promise<number | null> {
    return WorkspaceReadiness.hostCapacity({
      hosts: await this.hosts.inWorkspace(workspaceId),
      now: this.clock.now(),
    });
  }

  private async factsOf(
    workspaceId: WorkspaceId,
  ): Promise<WorkspaceRunnerFacts> {
    // One after the other: inside a transaction, as when an event handler asks, both repositories share one pg client, which refuses a second query while it runs one.
    const pools = await this.pools.inWorkspace(workspaceId);
    const hosts = await this.hosts.inWorkspace(workspaceId);

    return { pools, hosts, platform: this.platform, now: this.clock.now() };
  }
}
