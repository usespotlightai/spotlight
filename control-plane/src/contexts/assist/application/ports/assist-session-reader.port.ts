import type { OpenAssistSessions } from '@assist/application/ports/assist-session-waits.port';

export const ASSIST_SESSION_READER = Symbol('ASSIST_SESSION_READER');

export interface NamedSessionRow {
  readonly id: string;
  readonly purpose: string;
  readonly key: string;
  readonly basedOnRun: string;
}

export interface AssistSessionReaderPort {
  /** The sessions found among these, with what names them. */
  sessionsOf(ids: readonly string[]): Promise<readonly NamedSessionRow[]>;

  /** The runs of those of these sessions that have not settled. */
  openRunsOf(sessions: OpenAssistSessions): Promise<readonly string[]>;
}
