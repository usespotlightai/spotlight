export const WAKE_UP_ADMITTED = 'agents.wake-up-admitted.v1';

/** One thing that woke the agent. Late: it fell due while the agent was paused or at its ceiling. */
export type WakeUpCause = {
  readonly kind:
    | 'task-tagged'
    | 'goal-decided'
    | 'task-asked'
    | 'view-asked'
    | 'task-ended'
    | 'team-task-ended'
    | 'routine'
    | 'follow-up'
    | 'resumed';
  // Names the occurrence, as in the request.
  readonly key: string;
  readonly subject: string;
  readonly instruction: string | null;
  readonly late: boolean;
  // What happened outside, for a routine that waits for an event. Its text may come from anybody.
  readonly happened: {
    readonly event: string;
    readonly facts: Readonly<Record<string, string>>;
    // The open tasks of the team that it is about. Missing where the event is older than this field.
    readonly tasks?: readonly string[];
  } | null;
};

/** Where a routine is. Reference: the chat of a private place, the routine of an outside one, and null for the main chat. */
export type RoutinePlaceReference = {
  readonly kind: 'main' | 'private' | 'outside';
  readonly reference: string | null;
};

/** Where a wake-up reaches people: as for a routine, a thread that somebody started, or a question of a task. The reference names the chat of the thread, or the question. */
export type WakeUpPlaceReference = {
  readonly kind: 'main' | 'thread' | 'private' | 'outside' | 'question';
  readonly reference: string | null;
};

export type WakeUpAdmittedIntegrationEvent = {
  readonly kind: typeof WAKE_UP_ADMITTED;
  readonly wakeUpId: string;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly place: WakeUpPlaceReference;
  readonly trust: 'internal' | 'external';
  readonly causes: readonly WakeUpCause[];
};
