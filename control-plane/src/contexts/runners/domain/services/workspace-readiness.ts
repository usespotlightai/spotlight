import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import { PoolKey } from '@runners/domain/value-objects/pool-key.vo';

// What the deployment sets up for every workspace: the provisioner of the platform pool, and the platform egress.
export interface PlatformProvisioning {
  readonly poolSet: boolean;
  // A platform pool that Spotlight adds takes no work until the operator enables it.
  readonly poolStartsDisabled: boolean;
  // It takes runs that use secrets from the start, and it names an egress, which injects them.
  readonly poolStartsAllowingSecrets: boolean;
  readonly poolEgressSet: boolean;
  readonly egressSet: boolean;
}

export interface WorkspaceRunnerFacts {
  readonly pools: readonly RunnerPool[];
  readonly hosts: readonly RunnerHost[];
  readonly platform: PlatformProvisioning;
  readonly now: Date;
}

// For a workspace without its platform pool: the pool is on its way, and starts enabled. It never comes while a pool of the workspace's own holds its key, and after that pool is gone it comes with the next start of the control plane.
const startsWithPlatformRunners = ({
  pools,
  platform,
}: Pick<WorkspaceRunnerFacts, 'pools' | 'platform'>): boolean =>
  platform.poolSet &&
  !platform.poolStartsDisabled &&
  !pools.some((pool) => pool.key.equals(PoolKey.platform()));

export const WorkspaceReadiness = {
  // A runner can start work in the workspace: a pool provisions one on demand, or a host that serves a harness still reports in.
  readyToRun(facts: WorkspaceRunnerFacts): boolean {
    return (
      facts.pools.some((pool) => pool.canProvision(facts.platform.poolSet)) ||
      WorkspaceReadiness.readyForEgress(facts)
    );
  },

  // A runner can start work that needs egress: a pool provisions one with an egress, or a host, whose runners go out through Spotlight, serves a harness.
  readyForEgress(facts: WorkspaceRunnerFacts): boolean {
    return (
      facts.pools.some((pool) => pool.provisionsWithEgress(facts.platform)) ||
      facts.hosts.some((host) => host.servesAHarnessAt(facts.now))
    );
  },

  // Runs that use secrets wait for the operator: the workspace has no pool or trust of its own, whose runners take them, and the operator does not let the platform pool take them. What a run needs besides, such as labels, does not count.
  secretsWaitForTheOperator(facts: {
    readonly pools: readonly RunnerPool[];
    readonly trusts: readonly RunnerTrust[];
    readonly platform: Pick<PlatformProvisioning, 'poolSet'>;
  }): boolean {
    const provisioning = facts.pools.filter((pool) =>
      pool.canProvision(facts.platform.poolSet),
    );

    return (
      provisioning.length > 0 &&
      provisioning.every((pool) => !pool.allowsSecrets) &&
      !facts.pools.some((pool) => pool.acceptsPullToken) &&
      !facts.trusts.some((trust) => trust.injectsSecrets)
    );
  },

  // How many runs the workspace's hosts that take work now run at once; null when none does, as when its pools provision runners on demand.
  hostCapacity(
    facts: Pick<WorkspaceRunnerFacts, 'hosts' | 'now'>,
  ): number | null {
    const taking = facts.hosts.filter((host) => host.takesWorkAt(facts.now));

    return taking.length === 0
      ? null
      : taking.reduce((sum, host) => sum + host.report.capacity, 0);
  },

  // The deployment gives the workspace its platform runners: it sets the platform provisioner, and the workspace's platform pool is not disabled. The pool can still be on its way, as for a workspace created a moment ago: then it counts as it will start.
  hasPlatformRunners(
    facts: Pick<WorkspaceRunnerFacts, 'pools' | 'platform'>,
  ): boolean {
    const pool = facts.pools.find((each) => each.isPlatform);

    return pool
      ? facts.platform.poolSet && !pool.isDisabled
      : startsWithPlatformRunners(facts);
  },

  // The platform pool starts runners for the workspace, and egress injects the secrets of a run for them. As above, a pool that is on its way counts as it will start.
  platformPoolInjectsSecrets(
    facts: Pick<WorkspaceRunnerFacts, 'pools' | 'platform'>,
  ): boolean {
    const pool = facts.pools.find((each) => each.isPlatform);
    const { platform } = facts;

    return pool
      ? pool.injectsSecrets({
          platformPoolSet: platform.poolSet,
          platformEgressSet: platform.egressSet,
        })
      : startsWithPlatformRunners(facts) &&
          platform.poolStartsAllowingSecrets &&
          platform.poolEgressSet &&
          platform.egressSet;
  },
};
