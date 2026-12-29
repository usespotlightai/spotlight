export const AGENT_REST_BEGAN = 'agents.agent-rest-began.v1';

/** The agent is close to its monthly ceiling: only questions of tasks and people wake it. */
export type AgentRestBeganIntegrationEvent = {
  readonly kind: typeof AGENT_REST_BEGAN;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  // As in 2027-01.
  readonly month: string;
  // In whole US dollars.
  readonly ceiling: number;
  readonly managedBy: 'app' | 'terraform';
  readonly at: string;
};
