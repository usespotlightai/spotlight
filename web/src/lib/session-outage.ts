import type { UseQueryResult } from '@tanstack/react-query';

// The session could not be read because Spotlight's server did not answer:
// no connection, a gateway error, or a page in the API's place. Whether the
// person is signed in is unknown, so they must not be sent to sign in
// (QA R5-37).
export class ServerUnreachable extends Error {
  constructor() {
    super('Spotlight can’t reach its server.');
    this.name = 'ServerUnreachable';
  }
}

// True while the session has never been read because the server is
// unreachable. A session already read stays in use through an outage.
export const sessionUnreachable = (
  query: Pick<UseQueryResult, 'data' | 'failureReason'>,
): boolean =>
  query.data === undefined && query.failureReason instanceof ServerUnreachable;
