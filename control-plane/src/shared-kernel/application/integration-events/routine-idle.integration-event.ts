import type { RoutinePlaceReference } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const ROUTINE_IDLE = 'agents.routine-idle.v1';

/** A routine found nothing new for many turns in a row. It goes on. */
export type RoutineIdleIntegrationEvent = {
  readonly kind: typeof ROUTINE_IDLE;
  readonly routineId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: RoutinePlaceReference;
  readonly title: string;
};
