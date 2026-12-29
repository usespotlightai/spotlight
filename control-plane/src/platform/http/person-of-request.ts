import { createHash } from 'node:crypto';

import type { AccessQuestion } from '@platform/access/access-rechecks';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { bearerIn } from '@platform/http/bearer';
import type { RequestHeaders } from '@platform/http/request-headers';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface Reading {
  readonly extend: boolean;
}

interface Sessions {
  read(
    headers: RequestHeaders,
    reading?: Reading,
  ): Promise<AuthenticatedUser | null>;
  readBearer(
    token: string,
    reading?: Reading,
  ): Promise<AuthenticatedUser | null>;
}

const bearerOf = ({ authorization }: RequestHeaders): string | undefined =>
  bearerIn(typeof authorization === 'string' ? authorization : undefined);

export const personOfRequest = (
  headers: RequestHeaders,
  sessions: Sessions,
  reading?: Reading,
): Promise<AuthenticatedUser | null> => {
  const bearer = bearerOf(headers);

  return nonEmpty(bearer)
    ? sessions.readBearer(bearer, reading)
    : sessions.read(headers, reading);
};

// The key of a question stays in memory for a while, and a credential must not.
const credentialMark = (headers: RequestHeaders): string => {
  const bearer = bearerOf(headers);

  return createHash('sha256')
    .update(
      nonEmpty(bearer)
        ? `bearer ${bearer}`
        : `cookie ${String(headers.cookie ?? '')}`,
    )
    .digest('hex');
};

// Whether the session a connection was opened with is still one of that person. To ask does not make the session last longer.
export const stillSignedIn = (
  headers: RequestHeaders,
  person: string,
  sessions: Sessions,
): AccessQuestion => ({
  key: `session ${person} ${credentialMark(headers)}`,
  otherwise: 'signed-out',
  ask: async () =>
    (await personOfRequest(headers, sessions, { extend: false }))?.id ===
    person,
});
