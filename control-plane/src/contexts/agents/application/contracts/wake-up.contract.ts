/** Where a wake-up reaches people: the agent's main chat, a thread that somebody started there, somebody's private chat, or a thread that a routine opens. */
export type WakeUpPlaceView =
  | { readonly kind: 'main' }
  | { readonly kind: 'thread'; readonly chatId: string }
  | {
      readonly kind: 'private';
      readonly chatId: string;
      // Whose chat it is.
      readonly personId: string;
    }
  | { readonly kind: 'outside'; readonly routineId: string };

export type WakeUpCauseKind =
  | 'task-tagged'
  | 'task-asked'
  | 'task-ended'
  // A task that the agent does not follow. It only looks what the task leaves behind.
  | 'team-task-ended'
  | 'routine'
  | 'follow-up'
  | 'resumed';

export interface WakeUpCauseView {
  readonly kind: WakeUpCauseKind;
  // Names the occurrence, as in the request.
  readonly key: string;
  // The title of the task or routine.
  readonly subject: string;
  readonly instruction: string | null;
  // It fell due while the agent was paused, or near or at its ceiling.
  readonly late: boolean;
  // What happened outside, for a routine that waits for an event. Its text may come from anybody.
  readonly happened: {
    readonly event: string;
    readonly facts: Readonly<Record<string, string>>;
  } | null;
}

/** External: text from outside the team woke it, so the run may only read and propose. */
export type WakeUpTrust = 'internal' | 'external';

/** Quiet: the agent found nothing to say. */
export type WakeUpOutcome = 'quiet' | 'spoke' | 'failed';
