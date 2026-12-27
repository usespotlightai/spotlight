import type { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const AGENT_SLACK_APPS = Symbol('AGENT_SLACK_APPS');

export interface AgentSlackAppRepository {
  of(agentId: AgentId): Promise<AgentSlackApp | null>;

  withAppId(appId: SlackAppId): Promise<AgentSlackApp | null>;

  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly AgentSlackApp[]>;

  save(app: AgentSlackApp): Promise<void>;

  remove(app: AgentSlackApp): Promise<void>;

  // Also those whose secrets can no longer be decrypted.
  removeOfWorkspace(workspaceId: WorkspaceId): Promise<void>;
}
