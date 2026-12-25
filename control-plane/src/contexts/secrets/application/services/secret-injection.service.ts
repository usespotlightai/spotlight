import { Credential } from '@secrets/application/contracts/credential.contract';
import { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import { VerifyingSecret } from '@secrets/application/contracts/verifying-secret.contract';
import type {
  RunGrant,
  RunRequest,
  SecretInjectionPort,
  SpotlightRequest,
  VerifyingRequest,
} from '@secrets/application/ports/secret-injection.port';
import type {
  SecretStorePort,
  StoredSecret,
} from '@secrets/application/ports/secret-store.port';
import type { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import type { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { NoSuchSecretError } from '@secrets/domain/exceptions/no-such-secret.error';
import { SecretNotGrantedError } from '@secrets/domain/exceptions/secret-not-granted.error';
import type { RunGrantsRepository } from '@secrets/domain/repositories/run-grants.repository';
import { RunLease } from '@secrets/domain/value-objects/run-lease.vo';
import type { InjectedSecret } from '@secrets/domain/value-objects/secret-binding.vo';
import type { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { SecretTargets } from '@secrets/domain/value-objects/secret-targets.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Injecting = (stored: StoredSecret) => Promise<InjectedSecret>;

const standInFor =
  (url: string): Injecting =>
  async ({ secret }) =>
    new Promise((resolve) => {
      resolve(secret.standInFor(url));
    });

export class SecretInjection implements SecretInjectionPort {
  constructor(
    private readonly grants: RunGrantsRepository,
    private readonly changes: RunGrantsChanges,
    private readonly store: SecretStorePort,
  ) {}

  async grant(grant: RunGrant): Promise<void> {
    const lease = RunLease.of(RunId.of(grant.runId), grant.attempt);
    const granted: SecretGrant[] = [];

    for (const { secret } of await this.named(
      grant.workspaceId,
      grant.secrets,
    )) {
      granted.push(...secret.grantTo(lease.runId));
    }

    await this.changes.changed(
      { lease, workspaceId: WorkspaceId.of(grant.workspaceId) },
      (current) => current.grant(lease, granted),
    );
  }

  async forRun(request: RunRequest): Promise<InjectedSecrets> {
    return this.injected(
      request,
      await this.grantedTo(request),
      this.valueFor(request.url),
    );
  }

  forSpotlight(request: SpotlightRequest): Promise<InjectedSecrets> {
    return this.injected(request, () => undefined, this.valueFor(request.url));
  }

  standInsFor(request: SpotlightRequest): Promise<InjectedSecrets> {
    return this.injected(request, () => undefined, standInFor(request.url));
  }

  async standInsForRun(request: RunRequest): Promise<InjectedSecrets> {
    return this.injected(
      request,
      await this.grantedTo(request),
      standInFor(request.url),
    );
  }

  async forVerifying(request: VerifyingRequest): Promise<VerifyingSecret> {
    const [stored] = await this.named(request.workspaceId, [request.secret]);

    return VerifyingSecret.of((await stored.value()).revealed());
  }

  private async grantedTo(
    request: RunRequest,
  ): Promise<(secret: Secret) => void> {
    const lease = RunLease.of(RunId.of(request.runId), request.attempt);
    const existing = await this.grants.find(lease.runId);

    return (secret) => {
      const grant = secret.grantForUrl(lease.runId, request.url);

      if (!existing?.allows(lease, grant)) {
        throw new SecretNotGrantedError(secret.name.value, grant.host.value);
      }
    };
  }

  private valueFor(url: string): Injecting {
    return async (stored) =>
      stored.secret.injectedFor(url, await stored.value());
  }

  private async injected(
    request: SpotlightRequest,
    allowed: (secret: Secret) => void,
    injecting: Injecting,
  ): Promise<InjectedSecrets> {
    const injected: InjectedSecret[] = [];
    let targets = SecretTargets.none();

    for (const stored of await this.named(
      request.workspaceId,
      request.secrets,
    )) {
      const { secret } = stored;

      targets = targets.claim(secret.name, [secret.bindingForUrl(request.url)]);
      allowed(secret);
      injected.push(await injecting(stored));
    }

    return InjectedSecrets.of(
      injected.map((each) => ({
        location: each.location,
        name: each.name,
        value: Credential.of(each.revealedValue()),
        bare: Credential.of(each.revealedBare()),
      })),
    );
  }

  private async named(
    workspaceId: string,
    names: readonly string[],
  ): Promise<readonly StoredSecret[]> {
    const workspace = WorkspaceId.of(workspaceId);
    const found: StoredSecret[] = [];

    for (const name of new Set(names)) {
      const stored = await this.store.withValue(workspace, SecretName.of(name));

      if (!stored) {
        throw new NoSuchSecretError(name);
      }

      found.push(stored);
    }

    return found;
  }
}
