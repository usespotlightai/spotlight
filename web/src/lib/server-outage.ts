import type { UseQueryResult } from '@tanstack/react-query';

import { UnreadableAnswer } from '@/lib/api-client';
import { isGatewayStatus, sentRequestOf } from '@/lib/request-failure';

// Spotlight's server did not answer: no connection, a gateway error, or a
// page in the API's place. What the server would say (signed in or not, the
// workspace there or not) is unknown, so nothing may be concluded from it
// (QA R5-37).
export class ServerUnreachable extends Error {
  constructor() {
    super('Spotlight can’t reach its server.');
    this.name = 'ServerUnreachable';
  }
}

export const isUnreachable = (thrown: unknown): boolean => {
  if (
    thrown instanceof ServerUnreachable ||
    thrown instanceof UnreadableAnswer
  ) {
    return true;
  }

  const sent = sentRequestOf(thrown);
  return (
    sent !== null && (sent.status === null || isGatewayStatus(sent.status))
  );
};

const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 30_000;

export const unreachableRetryDelay = (failures: number): number =>
  Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_MAX_MS);

// For the queries the app shell waits on: keep trying for as long as the
// server is unreachable, and give up on other failures after `otherRetries`.
export const retryWhileUnreachable =
  (otherRetries: number) =>
  (failures: number, thrown: Error): boolean =>
    isUnreachable(thrown) || failures < otherRetries;

// True while a query has never answered because the server is unreachable.
// An answer already in hand stays in use through an outage.
export const waitingForServer = (
  query: Pick<UseQueryResult, 'data' | 'failureReason'>,
): boolean => query.data === undefined && isUnreachable(query.failureReason);

type WatchedQuery = {
  readonly state: {
    readonly data: unknown;
    readonly fetchStatus: 'fetching' | 'paused' | 'idle';
    readonly fetchFailureCount: number;
    readonly fetchFailureReason: unknown;
  };
  getObserversCount(): number;
};

// A query a page shows that has nothing yet and keeps trying because the
// server can't be reached, or because the browser is offline (QA R6-32).
export const stalledOnServer = (query: WatchedQuery): boolean =>
  query.getObserversCount() > 0 &&
  query.state.data === undefined &&
  (query.state.fetchStatus === 'paused' ||
    (query.state.fetchStatus === 'fetching' &&
      query.state.fetchFailureCount > 0 &&
      isUnreachable(query.state.fetchFailureReason)));
