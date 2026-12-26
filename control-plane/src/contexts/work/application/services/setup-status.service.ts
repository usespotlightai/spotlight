import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { ConfigurationAsCodePort } from '@identity/application/ports/configuration-as-code.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { SetupRunners } from '@work/application/rendering/setup-steps';
import type { SetupState } from '@work/domain/services/setup-list';

export interface TeamSetup {
  readonly state: SetupState;
  readonly runners: SetupRunners;
}

export class SetupStatus {
  constructor(
    private readonly connections: WorkspaceConnectionsPort,
    private readonly runners: RunnerReadinessPort,
    private readonly configuration: ConfigurationAsCodePort,
  ) {}

  async of(workspaceId: WorkspaceId): Promise<TeamSetup> {
    return {
      state: await this.stateFor(workspaceId),
      runners: {
        platform: await this.runners.hasPlatformRunners(workspaceId),
        selfService: this.runners.platformPoolSelfService(),
      },
    };
  }

  async stateFor(workspaceId: WorkspaceId): Promise<SetupState> {
    return {
      connectedToGitHub: await this.connections.isConnected(workspaceId),
      hasHarness: await this.runners.readyToRun(workspaceId),
      configured: await this.configuration.changedAsCodeIn(workspaceId),
    };
  }
}
