import type { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const AGENT_SPEND_REPOSITORY = Symbol('AGENT_SPEND_REPOSITORY');

export interface AgentSpendRepository {
  // Null before the first charge of the month.
  of(agentId: AgentId, month: SpendingMonth): Promise<AgentSpend | null>;

  // Of every month.
  allOf(agentId: AgentId): Promise<readonly AgentSpend[]>;

  // The month that holds this charge, reserved or settled.
  holding(key: string): Promise<AgentSpend | null>;

  // Those of the agents that are at their ceiling this month.
  stoppedAmong(
    agentIds: readonly AgentId[],
    month: SpendingMonth,
  ): Promise<readonly AgentId[]>;

  // Of earlier months, still marked as at their ceiling.
  stoppedBefore(
    month: SpendingMonth,
    max: number,
  ): Promise<readonly AgentSpend[]>;

  // The keys of charges reserved before this moment whose price never came.
  reservedBefore(moment: Date, max: number): Promise<readonly string[]>;

  save(spend: AgentSpend): Promise<void>;
}
