import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MODEL_KEYS = Symbol('MODEL_KEYS');

// How the Anthropic and OpenAI API keys of a workspace fit one harness. Providers are given by name.
export interface HarnessModelKeyFit {
  // The workspace has a key that egress can inject and that the harness reads. Whether the provider still accepts it is not known.
  readonly fits: boolean;
  // The providers whose keys the harness reads. None for a harness that reads neither.
  readonly providers: readonly string[];
  // A provider that the workspace has a key of, but whose keys the harness does not read.
  readonly otherProvider: string | null;
}

export interface ModelKeysPort {
  // For a harness that reads its key from any one of these secrets.
  fitOf(
    workspaceId: WorkspaceId,
    harnessKeys: readonly SecretName[],
  ): Promise<HarnessModelKeyFit>;
}
