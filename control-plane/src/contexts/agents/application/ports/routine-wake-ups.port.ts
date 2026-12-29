import type { RoutineWakeUp } from '@agents/domain/value-objects/ended-turn.vo';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const ROUTINE_WAKE_UPS = Symbol('ROUTINE_WAKE_UPS');

export interface RoutineWakeUpsPort {
  // Oldest first, and all of them when there was no last one.
  after(
    of: { readonly agentId: AgentId; readonly routineId: RoutineId },
    last: WakeUpId | null,
  ): Promise<readonly RoutineWakeUp[]>;
}
