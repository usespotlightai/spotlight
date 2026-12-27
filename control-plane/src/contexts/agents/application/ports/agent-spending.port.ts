import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const AGENT_SPENDING = Symbol('AGENT_SPENDING');

export interface AgentSpendingPort {
  // Counts what this run costs against the ceiling of the agent, for a run that no wake-up started, such as the summary
  // of a renewal. It never refuses, and doing it again changes nothing.
  charge(charged: {
    readonly agentId: AgentId;
    readonly runId: RunId;
  }): Promise<void>;
}
