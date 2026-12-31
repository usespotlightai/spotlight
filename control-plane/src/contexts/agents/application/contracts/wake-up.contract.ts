/** Where what a routine starts reaches people: the agent's main chat, somebody's private chat, or a thread that it opens. */
export type RoutinePlaceView =
  | { readonly kind: 'main' }
  | {
      readonly kind: 'private';
      readonly chatId: string;
      // Whose chat it is.
      readonly personId: string;
    }
  | { readonly kind: 'outside'; readonly routineId: string };

/** Where a wake-up reaches people: as for a routine, a thread that somebody started in the main chat, or a thread for one question of a task. */
export type WakeUpPlaceView =
  | RoutinePlaceView
  | { readonly kind: 'thread'; readonly chatId: string }
  // Names the question, in the words of whoever asks for the wake-up.
  | { readonly kind: 'question'; readonly question: string };

export type WakeUpCauseKind =
  | 'task-tagged'
  // A person decided on a goal of the agent.
  | 'goal-decided'
  | 'task-asked'
  // People decide on something of a task, and nobody waits for what the agent thinks of it.
  | 'view-asked'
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
    // The open tasks of the team that it is about. Absent on those stored before it was kept.
    readonly tasks?: readonly string[];
  } | null;
}

/** External: text from outside the team woke it, so the run may only read and propose. */
export type WakeUpTrust = 'internal' | 'external';

/** Quiet: the agent found nothing to say. */
export type WakeUpOutcome = 'quiet' | 'spoke' | 'failed';
