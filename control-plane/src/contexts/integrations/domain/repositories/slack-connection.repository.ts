import type { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SLACK_CONNECTIONS = Symbol('SLACK_CONNECTIONS');

export interface SlackConnectionRepository {
  of(workspaceId: WorkspaceId): Promise<SlackConnection | null>;

  save(connection: SlackConnection): Promise<void>;

  // Also one whose token can no longer be decrypted.
  removeOf(workspaceId: WorkspaceId): Promise<void>;
}
