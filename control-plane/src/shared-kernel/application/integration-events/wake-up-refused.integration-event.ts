import type {
  WakeUpCause,
  WakeUpPlaceReference,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const WAKE_UP_REFUSED = 'agents.wake-up-refused.v1';

export type WakeUpRefusedIntegrationEvent = {
  readonly kind: typeof WAKE_UP_REFUSED;
  readonly wakeUpId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: WakeUpPlaceReference;
  readonly because: 'paused' | 'at-ceiling';
  readonly causes: readonly WakeUpCause[];
};
