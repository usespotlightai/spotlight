export const AGENT_CHANGED = 'agents.agent-changed.v1';

export type AgentChangedIntegrationEvent = {
  readonly kind: typeof AGENT_CHANGED;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  readonly at: string;
};
