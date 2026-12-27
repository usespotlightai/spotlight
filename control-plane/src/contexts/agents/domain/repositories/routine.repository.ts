import type { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const ROUTINE_REPOSITORY = Symbol('ROUTINE_REPOSITORY');

export interface RoutineRepository {
  withId(id: RoutineId): Promise<Routine | null>;

  // Oldest first, without those that are finished.
  ofAgent(agentId: AgentId): Promise<readonly Routine[]>;

  // Also those that are finished.
  allOf(agentId: AgentId): Promise<readonly Routine[]>;

  // The ones that wait for this event and are active.
  waitingFor(
    event: string,
    teamIds: readonly TeamId[],
  ): Promise<readonly Routine[]>;

  dueAt(moment: Date, max: number): Promise<readonly Routine[]>;

  save(routine: Routine): Promise<void>;
}
