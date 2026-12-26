import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUNNER_READINESS = Symbol('RUNNER_READINESS');

// Whether runners can start work in a workspace. The Runners domain decides it from the pools and hosts of the workspace.
export interface RunnerReadinessPort {
  // A pool provisions a runner on demand, or a host that serves a harness still reports in.
  readyToRun(workspaceId: WorkspaceId): Promise<boolean>;

  // The deployment gives the workspace its platform runners: it sets the platform provisioner, and the workspace's platform pool is not disabled. The pool can still be on its way, as for a workspace created a moment ago: then it counts as it will start.
  hasPlatformRunners(workspaceId: WorkspaceId): Promise<boolean>;

  // The platform pool runs agents for the workspace and gives them the secrets of the workspace, which the operator can forbid. As above, a pool that is on its way counts as it will start.
  platformPoolInjectsSecrets(workspaceId: WorkspaceId): Promise<boolean>;

  // The workspace chooses whether it uses the platform pool: the deployment has a settings page that turns the pool on and off.
  platformPoolSelfService(): boolean;

  // No pool or trust of the workspace's own can take runs that use secrets, and the operator does not let the platform pool take them.
  secretsWaitForTheOperator(workspaceId: WorkspaceId): Promise<boolean>;

  // How many runs the workspace's hosts that take work now run at once; null when none does.
  hostCapacity(workspaceId: WorkspaceId): Promise<number | null>;
}
