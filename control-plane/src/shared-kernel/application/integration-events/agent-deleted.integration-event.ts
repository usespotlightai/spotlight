export const AGENT_DELETED = 'agents.agent-deleted.v1';

export type AgentDeletedIntegrationEvent = {
  readonly kind: typeof AGENT_DELETED;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  readonly at: string;
};
