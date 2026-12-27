import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const WAKE_UP_REPOSITORY = Symbol('WAKE_UP_REPOSITORY');

export interface WakeUpRepository {
  withId(id: WakeUpId): Promise<WakeUp | null>;

  ofRun(runId: RunId): Promise<WakeUp | null>;

  // Until the transaction ends, no other wake-up of the agent is requested or admitted.
  lockOf(agentId: AgentId): Promise<void>;

  // The one that an occurrence joined, whatever became of it.
  withCause(agentId: AgentId, key: string): Promise<WakeUp | null>;

  waitingAt(agentId: AgentId, place: WakeUpPlace): Promise<WakeUp | null>;

  // At most one in each place, oldest first.
  waitingOf(agentId: AgentId): Promise<readonly WakeUp[]>;

  inFlightOf(agentId: AgentId): Promise<WakeUp | null>;

  // Admitted or started last before this moment, oldest first, and those after the last one that was read.
  inFlightSince(
    before: Date,
    max: number,
    after: WakeUp | null,
  ): Promise<readonly WakeUp[]>;

  someOf(agentId: AgentId, max: number): Promise<readonly WakeUp[]>;

  // Newest first: those that this person may see.
  recentOf(
    agentId: AgentId,
    viewer: UserId,
    max: number,
  ): Promise<readonly WakeUp[]>;

  save(wakeUp: WakeUp): Promise<void>;
}
