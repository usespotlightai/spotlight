import type { RoutinePlaceReference } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const ROUTINE_PAUSED = 'agents.routine-paused.v1';

/** A routine stopped itself, because its turns failed one after the other. */
export type RoutinePausedIntegrationEvent = {
  readonly kind: typeof ROUTINE_PAUSED;
  readonly routineId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: RoutinePlaceReference;
  readonly title: string;
};
