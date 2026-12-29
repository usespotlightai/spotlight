export const AGENT_CREATED = 'agents.agent-created.v1';

export type AgentCreatedIntegrationEvent = {
  readonly kind: typeof AGENT_CREATED;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  readonly at: string;
};
