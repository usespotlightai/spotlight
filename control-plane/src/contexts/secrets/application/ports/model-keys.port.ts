import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MODEL_KEYS = Symbol('MODEL_KEYS');

export interface ModelKeysPort {
  // The workspace has an Anthropic or OpenAI API key that egress can inject for the harnesses that read it. Whether the provider still accepts the key is not known.
  usableIn(workspaceId: WorkspaceId): Promise<boolean>;
}
