import type { AgentSlackAppStatus } from '@integrations/domain/aggregates/agent-slack-app.aggregate';

export interface SlackConnectionDto {
  // Whether this deployment can make Slack apps for agents.
  readonly available: boolean;
  readonly status: 'not-connected' | 'connected' | 'disconnecting';
  // The name of the Slack workspace.
  readonly account: string | null;
  readonly agents: readonly {
    readonly agentId: string;
    readonly status: AgentSlackAppStatus;
  }[];
}
