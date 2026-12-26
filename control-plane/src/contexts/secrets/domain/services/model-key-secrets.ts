import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import type { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { ModelProvider } from '@secrets/domain/value-objects/model-provider.vo';
import { SecretBindings } from '@secrets/domain/value-objects/secret-bindings.vo';
import type { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { DEFAULT_SECRET_SANDBOX } from '@secrets/domain/value-objects/secret-sandbox.vo';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const ModelKeySecrets = {
  // The secret of the key's provider with this key as its value. A secret that the workspace has already keeps its bindings, and must be bound to the provider.
  holding(
    existing: Secret | null,
    key: ModelKey,
    input: {
      newId: () => SecretId;
      workspaceId: WorkspaceId;
      by: ChangeActor;
      at: Date;
    },
  ): Secret {
    const { provider, value } = key;
    const { by, at, workspaceId } = input;

    existing?.bindingForUrl(provider.url);

    const secret =
      existing ??
      Secret.create(
        {
          name: provider.secretName,
          bindings: SecretBindings.only(provider.binding),
          sandbox: DEFAULT_SECRET_SANDBOX,
          value: null,
          valueVersion: null,
        },
        { id: input.newId(), workspaceId, by, at },
      );

    return secret.setValue(value, by, at);
  },

  // One of the secrets is a model key that egress can inject: it holds a value and is bound to a host.
  anyUsable(secrets: readonly Secret[]): boolean {
    return secrets.some(
      (secret) =>
        secret.holdsValue &&
        !secret.bindings.isEmpty &&
        ModelProvider.all.some((provider) => provider.keyIsNamed(secret.name)),
    );
  },
};
