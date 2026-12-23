import type { RunWaitFact } from '@runs/application/ports/run-facts.port';

export const ASSIST_SESSION_WAITS = Symbol('ASSIST_SESSION_WAITS');

export interface OpenAssistSessions {
  readonly workspaceId: string;
  /** The purpose the sessions were ordered for, such as `replays.change-judge`. */
  readonly purpose: string;
  /** The runs the sessions are based on. */
  readonly basedOnRuns: readonly string[];
}

export interface AssistSessionWaitsPort {
  /** Why the queued runs of these sessions wait, one for each run that waits; none for a run that a runner took. */
  waitsOf(sessions: OpenAssistSessions): Promise<readonly RunWaitFact[]>;
}
