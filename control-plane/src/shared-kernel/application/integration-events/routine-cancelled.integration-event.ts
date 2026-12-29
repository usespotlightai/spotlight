import type { RoutinePlaceReference } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const ROUTINE_CANCELLED = 'agents.routine-cancelled.v1';

export type RoutineCancelledIntegrationEvent = {
  readonly kind: typeof ROUTINE_CANCELLED;
  readonly routineId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: RoutinePlaceReference;
  readonly title: string;
  // The id is the run of the agent or the person, and null for Terraform.
  readonly by: {
    readonly kind: 'agent' | 'person' | 'terraform';
    readonly id: string | null;
  };
};
