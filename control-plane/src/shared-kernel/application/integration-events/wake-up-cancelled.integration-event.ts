import type {
  WakeUpCause,
  WakeUpPlaceReference,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const WAKE_UP_CANCELLED = 'agents.wake-up-cancelled.v1';

/** The conversation that a wake-up belongs to is gone, so it does not run. */
export type WakeUpCancelledIntegrationEvent = {
  readonly kind: typeof WAKE_UP_CANCELLED;
  readonly wakeUpId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: WakeUpPlaceReference;
  readonly causes: readonly WakeUpCause[];
};
