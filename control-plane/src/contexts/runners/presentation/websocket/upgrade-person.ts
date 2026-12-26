import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { personOfRequest } from '@platform/http/person-of-request';
import { refuseUpgrade } from '@platform/websocket/upgrades';
import { CLOSED_FOR } from '@runners/presentation/websocket/sandbox-doors';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// The person who opens a sandbox socket, or null once the socket is refused.
export const upgradePerson = async (
  request: IncomingMessage,
  socket: Duplex,
  people: SessionReaderPort,
  logger: LoggerPort,
): Promise<AuthenticatedUser | null> => {
  try {
    const person = await personOfRequest(request.headers, people);

    if (!person) {
      refuseUpgrade(
        socket,
        401,
        'Your session is missing or expired. Please sign in, or run spotlight login.',
      );
    }

    return person;
  } catch (error) {
    logger.warn({ error }, 'Could not read the session of a sandbox socket');
    refuseUpgrade(socket, 503, CLOSED_FOR.unanswered.reason);
    return null;
  }
};
