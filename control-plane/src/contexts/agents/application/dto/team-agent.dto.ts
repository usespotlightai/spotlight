import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';

export const AGENT_STANDINGS = ['active', 'paused', 'at-ceiling'] as const;

export type AgentStanding = (typeof AGENT_STANDINGS)[number];

/** An agent in the lists of the app. */
export interface TeamAgentDto extends Pick<
  AgentRecord,
  'id' | 'teamId' | 'key' | 'name' | 'role' | 'avatar' | 'managedBy'
> {
  readonly paused: boolean;
  readonly standing: AgentStanding;
  readonly createdAt: Date;
}

/** An agent with its settings, and what the person who reads them may do. */
export interface AgentSettingsDto
  extends
    TeamAgentDto,
    Pick<
      AgentRecord,
      | 'prompt'
      | 'harness'
      | 'model'
      | 'effort'
      | 'repositories'
      | 'tools'
      | 'tasks'
      | 'monthlyCeiling'
      | 'routines'
    > {
  readonly rights: {
    // Name, role, avatar, prompt, harness, model and effort.
    readonly describes: boolean;
    // Tools, lines and ceiling, and deleting it.
    readonly limits: boolean;
    readonly pauses: boolean;
  };
}
