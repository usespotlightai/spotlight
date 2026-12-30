import type {
  WakeUpCause,
  WakeUpPlaceReference,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';

export const WAKE_UP_CANCELLED = 'agents.wake-up-cancelled.v1';

/** The conversation that a wake-up belongs to is gone, or its agent, or the only question it was for is closed, or it took too long to answer. It does not go on. */
export type WakeUpCancelledIntegrationEvent = {
  readonly kind: typeof WAKE_UP_CANCELLED;
  readonly wakeUpId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: WakeUpPlaceReference;
  readonly causes: readonly WakeUpCause[];
  /** Absent on events recorded before it was added. */
  readonly because?:
    | 'agent-gone'
    | 'conversation-gone'
    | 'question-closed'
    | 'took-too-long';
};
