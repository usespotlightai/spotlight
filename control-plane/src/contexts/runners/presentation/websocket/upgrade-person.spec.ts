import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';

import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import { upgradePerson } from '@runners/presentation/websocket/upgrade-person';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const ADA = { id: 'user_ada', email: 'ada@example.com', name: 'Ada' };

const upgrading = async (read: SessionReaderPort['read']) => {
  const socket = new PassThrough();
  const person = await upgradePerson(
    partial<IncomingMessage>({ headers: { cookie: 'session=a' } }),
    socket,
    partial<SessionReaderPort>({ read }),
    partial<LoggerPort>({ warn: vi.fn() }),
  );
  const refused = socket.writableEnded;
  socket.end();

  return { person, refused, answer: await text(socket) };
};

describe('upgradePerson', () => {
  it('names the person, and leaves the socket to the caller', async () => {
    expect(await upgrading(async () => ADA)).toEqual({
      person: ADA,
      refused: false,
      answer: '',
    });
  });

  it('refuses a socket without a session with 401', async () => {
    const { person, answer } = await upgrading(async () => null);

    expect(person).toBeNull();
    expect(answer).toMatch(/^HTTP\/1\.1 401 /);
    expect(answer).toContain('Please sign in');
  });

  it('does not say the session ended when it cannot be read', async () => {
    const { person, answer } = await upgrading(async () => {
      throw new Error('the database is gone');
    });

    expect(person).toBeNull();
    expect(answer).toMatch(/^HTTP\/1\.1 503 /);
    expect(answer).toContain('could not check your access');
    expect(answer).not.toContain('session');
  });
});
