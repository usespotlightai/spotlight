export const AGENT_REST_ENDED = 'agents.agent-rest-ended.v1';

/** The agent has room for its own work again, or it reached its ceiling, which is told beside this. */
export type AgentRestEndedIntegrationEvent = {
  readonly kind: typeof AGENT_REST_ENDED;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  // When it first stopped or rested. Null when Spotlight did not keep the time.
  readonly stoppedAt: string | null;
  readonly at: string;
};
