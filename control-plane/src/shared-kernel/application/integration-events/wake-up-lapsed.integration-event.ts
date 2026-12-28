import type {
  WakeUpCause,
  WakeUpPlaceReference,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const WAKE_UP_LAPSED = 'agents.wake-up-lapsed.v1';

/** An admitted wake-up whose run never started, or ended without a word. */
export type WakeUpLapsedIntegrationEvent = {
  readonly kind: typeof WAKE_UP_LAPSED;
  readonly wakeUpId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: WakeUpPlaceReference;
  readonly causes: readonly WakeUpCause[];
};
