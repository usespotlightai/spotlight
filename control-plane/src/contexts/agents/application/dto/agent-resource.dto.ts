import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export interface AgentResourceDto extends AgentRecord {
  readonly address: string;
  readonly warnings: readonly ConfigurationProblem[];
}
