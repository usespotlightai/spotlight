import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';

export const ASSIST_SESSION_WAITS = Symbol('ASSIST_SESSION_WAITS');

export interface OrderedAssistSessions {
  readonly workspaceId: string;
  /** The purpose the sessions were ordered for, such as `replays.change-judge`. */
  readonly purpose: string;
  /** The keys the sessions were ordered under. */
  readonly keys: readonly string[];
}

export interface AssistSessionWaitsPort {
  /** Why the queued runs of these sessions wait, one for each run that waits; none for a run that a runner took. */
  waitsOf(sessions: OrderedAssistSessions): Promise<readonly QueuedWaitFact[]>;
}
