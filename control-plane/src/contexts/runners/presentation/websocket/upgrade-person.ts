import type { IncomingMessage } from 'node:http';

import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { bearerIn } from '@platform/http/bearer';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const upgradePerson = async (
  request: IncomingMessage,
  people: SessionReaderPort,
  logger: LoggerPort,
): Promise<AuthenticatedUser | null> => {
  const authorization = request.headers.authorization;
  const bearer = bearerIn(
    typeof authorization === 'string' ? authorization : undefined,
  );

  try {
    return nonEmpty(bearer)
      ? await people.readBearer(bearer)
      : await people.read(request.headers);
  } catch (error) {
    logger.warn({ error }, 'Could not read the session of a sandbox socket');
    return null;
  }
};
