import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const AGENT_RECORDS = Symbol('AGENT_RECORDS');

export interface AgentRecordsPort {
  withId(id: AgentId): Promise<AgentRecord | null>;

  // Oldest first.
  ofTeam(teamId: TeamId): Promise<readonly AgentRecord[]>;
}
