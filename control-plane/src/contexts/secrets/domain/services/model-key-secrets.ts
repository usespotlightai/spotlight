import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import type { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { ModelProvider } from '@secrets/domain/value-objects/model-provider.vo';
import { SecretBindings } from '@secrets/domain/value-objects/secret-bindings.vo';
import type { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { DEFAULT_SECRET_SANDBOX } from '@secrets/domain/value-objects/secret-sandbox.vo';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ModelKeyFit {
  readonly fits: boolean;
  readonly providers: readonly ModelProvider[];
  readonly otherProvider: ModelProvider | null;
}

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

  // How the workspace's model keys fit a harness that reads its key from any one of these secrets: the providers whose keys it reads, and another provider that the workspace has a key of. Only a key that egress can inject counts: it holds a value and is bound to a host.
  fitOf(
    secrets: readonly Secret[],
    harnessKeys: readonly SecretName[],
  ): ModelKeyFit {
    const usable = secrets
      .filter((each) => each.holdsValue && !each.bindings.isEmpty)
      .map((each) => each.name);
    const providers = ModelProvider.all.filter((provider) =>
      harnessKeys.some((name) => provider.keyIsNamed(name)),
    );

    return {
      fits: usable.some(
        (held) =>
          harnessKeys.some((name) => name.equals(held)) &&
          providers.some((provider) => provider.keyIsNamed(held)),
      ),
      providers,
      otherProvider:
        ModelProvider.all.find(
          (provider) =>
            !providers.includes(provider) &&
            usable.some((held) => provider.keyIsNamed(held)),
        ) ?? null,
    };
  },
};
