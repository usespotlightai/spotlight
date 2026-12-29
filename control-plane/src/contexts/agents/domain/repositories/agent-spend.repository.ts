import type {
  AgentSpend,
  Charge,
} from '@agents/domain/aggregates/agent-spend.aggregate';
import type { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const AGENT_SPEND_REPOSITORY = Symbol('AGENT_SPEND_REPOSITORY');

export type OpenCharge = Pick<Charge, 'key' | 'at'>;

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

  // Charges reserved before this moment whose price did not come yet, oldest first, and those after the last one that was read.
  reservedBefore(
    moment: Date,
    max: number,
    after: OpenCharge | null,
  ): Promise<readonly OpenCharge[]>;

  save(spend: AgentSpend): Promise<void>;
}
