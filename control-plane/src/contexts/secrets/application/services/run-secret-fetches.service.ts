import type {
  DeniedSecret,
  FetchedSecret,
  FetchedSecrets,
  RunSecretFetch,
} from '@secrets/application/contracts/run-secret-fetch.contract';
import { RunGrantsBusyError } from '@secrets/application/errors/run-grants-busy.error';
import type {
  RunSecretFetchesPort,
  WhileRunIsHeld,
} from '@secrets/application/ports/run-secret-fetches.port';
import type {
  SealingRecipient,
  SecretSealingPort,
} from '@secrets/application/ports/secret-sealing.port';
import type {
  SecretStorePort,
  StoredSecret,
} from '@secrets/application/ports/secret-store.port';
import { deniedFor } from '@secrets/application/services/denied-secrets';
import type { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { NoSuchSecretError } from '@secrets/domain/exceptions/no-such-secret.error';
import { RunGrantsVersionConflictError } from '@secrets/domain/exceptions/run-grants-version-conflict.error';
import { EgressId } from '@secrets/domain/value-objects/egress-id.vo';
import { Recipient } from '@secrets/domain/value-objects/recipient.vo';
import { RunLease } from '@secrets/domain/value-objects/run-lease.vo';
import { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import type { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { SecretTargets } from '@secrets/domain/value-objects/secret-targets.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface Granting {
  readonly stored: StoredSecret;
  readonly grants: readonly SecretGrant[];
}

export class RunSecretFetches implements RunSecretFetchesPort {
  constructor(
    private readonly changes: RunGrantsChanges,
    private readonly store: SecretStorePort,
    private readonly sealing: SecretSealingPort,
  ) {}

  async fetchSecrets(
    request: RunSecretFetch,
    whileHeld: WhileRunIsHeld,
  ): Promise<FetchedSecrets | null> {
    const recipient = this.sealing.recipientOf(request.recipient);
    const workspaceId = WorkspaceId.of(request.workspaceId);
    const runId = RunId.of(request.runId);
    const lease = RunLease.of(runId, request.attempt);
    const granting: Granting[] = [];
    const denied: DeniedSecret[] = [];
    let targets = SecretTargets.none();

    for (const name of new Set(request.injectedSecrets)) {
      try {
        const stored = await this.store.withValue(
          workspaceId,
          SecretName.of(name),
        );

        if (!stored) {
          throw new NoSuchSecretError(name);
        }

        const { secret } = stored;

        const grants = secret.grantTo(runId);

        targets = targets.claim(secret.name, secret.injectedBindings());
        granting.push({ stored, grants });
      } catch (error) {
        denied.push(deniedFor(name, error));
      }
    }

    const fetcher = SecretFetcher.of(
      Recipient.of(recipient.key),
      request.sharedEgress === null ? null : EgressId.of(request.sharedEgress),
    );
    const recorded = await this.recording(runId, () =>
      whileHeld(() =>
        this.changes.changed({ lease, workspaceId }, (current) =>
          current
            .grant(
              lease,
              granting.flatMap((each) => each.grants),
            )
            .recordFetch(lease, fetcher),
        ),
      ),
    );

    if (!recorded) {
      return null;
    }

    const secrets: FetchedSecret[] = [];

    for (const { stored, grants } of granting) {
      try {
        const sealed: FetchedSecret[] = [];

        for (const grant of grants) {
          sealed.push(await this.fetched(stored, grant, recipient, runId));
        }

        secrets.push(...sealed);
      } catch (error) {
        denied.push(deniedFor(stored.secret.name.value, error));
      }
    }

    return { secrets, denied };
  }

  // An egress sidecar gives up on a refusal, and asks again where the server only cannot answer now.
  private async recording(
    runId: RunId,
    record: () => Promise<boolean>,
  ): Promise<boolean> {
    try {
      return await record();
    } catch (error) {
      if (error instanceof RunGrantsVersionConflictError) {
        throw new RunGrantsBusyError(runId.value);
      }

      throw error;
    }
  }

  private async fetched(
    stored: StoredSecret,
    grant: SecretGrant,
    recipient: SealingRecipient,
    runId: RunId,
  ): Promise<FetchedSecret> {
    const { secret } = stored;
    const binding = secret.bindingFor(grant);
    const injection = {
      secret: secret.name.value,
      host: binding.host.value,
      location: binding.target.location,
      name: binding.target.name,
      prefix: binding.prefix,
    };
    return {
      ...injection,
      sealed: this.sealing.seal(
        secret.injectable(await stored.value()),
        recipient,
        { subject: runId.value, secretName: secret.name.value },
      ),
    };
  }
}
