import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { ConfigurationAsCodePort } from '@identity/application/ports/configuration-as-code.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import type {
  HarnessModelKeyFit,
  ModelKeysPort,
} from '@secrets/application/ports/model-keys.port';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { SetupFacts } from '@work/application/rendering/setup-steps';
import type { SetupState } from '@work/domain/services/setup-list';

export interface TeamSetup {
  readonly state: SetupState;
  readonly facts: SetupFacts;
  // The workspace has a key of this provider, but the default harness does not read it.
  readonly otherProvider: string | null;
}

interface SetupList {
  readonly needsModelKey: boolean;
  readonly facts: SetupFacts;
}

export class SetupStatus {
  constructor(
    private readonly connections: WorkspaceConnectionsPort,
    private readonly runners: RunnerReadinessPort,
    private readonly harnesses: Pick<
      HarnessLaunchPort,
      'catalogue' | 'defaultHarness'
    >,
    private readonly modelKeys: ModelKeysPort,
    private readonly configuration: ConfigurationAsCodePort,
  ) {}

  async of(workspaceId: WorkspaceId): Promise<TeamSetup> {
    const harness = this.defaultHarness();
    const fit = await this.fitOf(workspaceId, harness);

    return {
      state: await this.stateWith(fit, workspaceId),
      facts: await this.factsWith(fit, harness, workspaceId),
      otherProvider: fit.otherProvider,
    };
  }

  async stateFor(workspaceId: WorkspaceId): Promise<SetupState> {
    return this.stateWith(
      await this.fitOf(workspaceId, this.defaultHarness()),
      workspaceId,
    );
  }

  // Which steps the list has and what it says of them, without how far the team is.
  async listFor(workspaceId: WorkspaceId): Promise<SetupList> {
    const harness = this.defaultHarness();
    const fit = await this.fitOf(workspaceId, harness);

    return {
      needsModelKey: await this.needsModelKey(fit, workspaceId),
      facts: await this.factsWith(fit, harness, workspaceId),
    };
  }

  private async stateWith(
    fit: HarnessModelKeyFit,
    workspaceId: WorkspaceId,
  ): Promise<SetupState> {
    return {
      connectedToGitHub: await this.connections.isConnected(workspaceId),
      hasHarness: await this.runners.readyToRun(workspaceId),
      needsModelKey: await this.needsModelKey(fit, workspaceId),
      hasModelKey: fit.fits,
      configured: await this.configuration.changedAsCodeIn(workspaceId),
    };
  }

  private async factsWith(
    { providers }: HarnessModelKeyFit,
    { name }: HarnessCatalogueEntry,
    workspaceId: WorkspaceId,
  ): Promise<SetupFacts> {
    return {
      runners: {
        platform: await this.runners.hasPlatformRunners(workspaceId),
        selfService: this.runners.platformPoolSelfService(),
      },
      modelKey: { harness: name, providers },
    };
  }

  // `spotlight host init` asks for the key of an own host, so only the platform pool needs one here. The step takes no key for a harness that reads none of these providers.
  private async needsModelKey(
    { providers }: HarnessModelKeyFit,
    workspaceId: WorkspaceId,
  ): Promise<boolean> {
    return (
      providers.length > 0 &&
      (await this.runners.platformPoolInjectsSecrets(workspaceId))
    );
  }

  private fitOf(
    workspaceId: WorkspaceId,
    { harnessKeys }: HarnessCatalogueEntry,
  ): Promise<HarnessModelKeyFit> {
    return this.modelKeys.fitOf(
      workspaceId,
      harnessKeys.map((each) => SecretName.of(each)),
    );
  }

  private defaultHarness(): HarnessCatalogueEntry {
    const { value } = this.harnesses.defaultHarness();
    const harness = this.harnesses
      .catalogue()
      .find((each) => each.id === value);

    if (!harness) {
      throw new Error(`The catalogue has no default harness ${value}`);
    }

    return harness;
  }
}
