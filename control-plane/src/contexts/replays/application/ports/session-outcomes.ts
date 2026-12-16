import type { JudgingFailureCode } from '@replays/domain/value-objects/judging-failure.vo';

/** What a port answers while the judging session it ordered has not settled: the job waits and asks again. */
export interface SessionWaiting {
  readonly status: 'waiting';
}

export const SESSION_WAITING: SessionWaiting = { status: 'waiting' };

/**
 * What a port answers when runs refused the judging session's run as ordered: the team's judge cannot run as set, so
 * the judging is held until it changes, never answered by no one.
 */
export interface SessionRefused {
  readonly status: 'refused';
}

export const SESSION_REFUSED: SessionRefused = { status: 'refused' };

/** How a judging session that failed counts for the judging: never retried when it had nowhere to run. */
export type SessionFailureCode = Extract<
  JudgingFailureCode,
  'unavailable' | 'request-failed' | 'unreadable'
>;

/** What a port answers when the session it ordered failed, or submitted a result it cannot read. */
export interface SessionFailed {
  readonly status: 'failed';
  readonly failure: SessionFailureCode;
}

/** A judging session that stopped waiting, named the way it was published. */
export interface SettledSession {
  readonly workspaceId: string;
  readonly purpose: string;
  readonly key: string;
}

const isWaiting = <T extends { readonly status: string }>(
  answer: T | SessionWaiting,
): answer is SessionWaiting => answer.status === 'waiting';

/**
 * Decides a round of several sessions once every one of them is ordered: the round waits while any session waits,
 * and goes on with every answer once none does.
 */
export const allSettled = <T extends { readonly status: string }>(
  answers: readonly (T | SessionWaiting)[],
): readonly Exclude<T, SessionWaiting>[] | SessionWaiting => {
  const settled = answers.filter(
    (each): each is Exclude<T, SessionWaiting> => !isWaiting(each),
  );

  return settled.length === answers.length ? settled : SESSION_WAITING;
};
