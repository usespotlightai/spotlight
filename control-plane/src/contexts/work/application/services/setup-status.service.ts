import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { ConfigurationAsCodePort } from '@identity/application/ports/configuration-as-code.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { ModelKeysPort } from '@secrets/application/ports/model-keys.port';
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
    private readonly modelKeys: ModelKeysPort,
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
      // `spotlight host init` asks for the key of an own host, so only the platform pool needs one here.
      needsModelKey: await this.runners.platformPoolInjectsSecrets(workspaceId),
      hasModelKey: await this.modelKeys.usableIn(workspaceId),
      configured: await this.configuration.changedAsCodeIn(workspaceId),
    };
  }
}
