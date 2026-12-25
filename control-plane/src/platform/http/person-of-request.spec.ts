import { stillSignedIn } from '@platform/http/person-of-request';
import { describe, expect, it, vi } from 'vitest';

const ADA = { id: 'user_ada', email: 'ada@example.com', name: 'Ada' };

const sessions = () => ({
  read: vi.fn(async () => ADA),
  readBearer: vi.fn(async () => ADA),
});

describe('stillSignedIn', () => {
  it('has one key for each session of a person, without the credential in it', () => {
    const keyOf = (headers: Record<string, string>, person = ADA.id) =>
      stillSignedIn(headers, person, sessions()).key;
    const keys = [
      keyOf({ cookie: 'session=first' }),
      keyOf({ cookie: 'session=second' }),
      keyOf({ authorization: 'Bearer first' }),
      keyOf({ cookie: 'session=first' }, 'user_bea'),
    ];

    expect(new Set(keys).size).toBe(4);
    expect(keyOf({ cookie: 'session=first' })).toBe(keys[0]);
    expect(keys.join()).not.toMatch(/first|second/);
  });

  it('tells two sessions apart behind a proxy that adds its own credential', () => {
    const keyOf = (session: string) =>
      stillSignedIn(
        { authorization: 'Basic cHJveHk6c2VjcmV0', cookie: session },
        ADA.id,
        sessions(),
      ).key;

    expect(keyOf('session=first')).not.toBe(keyOf('session=second'));
    expect(keyOf('session=first')).toBe(keyOf('session=first'));
  });

  it('asks for the same person, and does not make the session last longer', async () => {
    const all = sessions();

    expect(await stillSignedIn({ cookie: 'a' }, ADA.id, all).ask()).toBe(true);
    expect(await stillSignedIn({ cookie: 'a' }, 'user_bea', all).ask()).toBe(
      false,
    );
    await stillSignedIn({ authorization: 'Bearer b' }, ADA.id, all).ask();

    expect(all.read).toHaveBeenCalledWith({ cookie: 'a' }, { extend: false });
    expect(all.readBearer).toHaveBeenCalledExactlyOnceWith('b', {
      extend: false,
    });
  });
});
