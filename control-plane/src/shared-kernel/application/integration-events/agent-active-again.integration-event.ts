export const AGENT_ACTIVE_AGAIN = 'agents.agent-active-again.v1';

/** Somebody resumed the agent, or it has room under its ceiling again. It may still be stopped for the other reason. */
export type AgentActiveAgainIntegrationEvent = {
  readonly kind: typeof AGENT_ACTIVE_AGAIN;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  // When it first stopped or rested. Null when Spotlight did not keep the time.
  readonly stoppedAt: string | null;
  readonly at: string;
};
