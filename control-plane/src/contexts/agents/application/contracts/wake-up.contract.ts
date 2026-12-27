/** Where a wake-up reaches people: the agent's main chat, somebody's private chat, or a thread that a routine opens. */
export type WakeUpPlaceView =
  | { readonly kind: 'main' }
  | { readonly kind: 'private'; readonly chatId: string }
  | { readonly kind: 'outside'; readonly routineId: string };

export type WakeUpCauseKind =
  | 'task-asked'
  | 'task-ended'
  | 'routine'
  | 'follow-up'
  | 'resumed';

export interface WakeUpCauseView {
  readonly kind: WakeUpCauseKind;
  // The title of the task or routine.
  readonly subject: string;
  readonly instruction: string | null;
  // It fell due while the agent was paused or at its ceiling.
  readonly late: boolean;
}

/** External: text from outside the team woke it, so the run may only read and propose. */
export type WakeUpTrust = 'internal' | 'external';

/** Quiet: the agent found nothing to say. */
export type WakeUpOutcome = 'quiet' | 'spoke' | 'failed';
