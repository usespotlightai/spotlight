import { StorableClient } from '@platform/persistence/storable-client';
import { Client } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

const NUL = String.fromCharCode(0);

describe('a client that sends only what Postgres stores', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('replaces each NUL in the texts of a query, also in a list, and sends the rest as it is', () => {
    const sent = vi.spyOn(Client.prototype, 'query').mockReturnValue();
    const at = new Date();
    const query = { text: 'select $1' };
    const done = () => {};

    new StorableClient().query(
      query,
      [`a${NUL}b`, [`c${NUL}`, 'd'], at, null, 3],
      done,
    );

    expect(sent).toHaveBeenCalledExactlyOnceWith(
      query,
      ['a\uFFFDb', ['c\uFFFD', 'd'], at, null, 3],
      done,
    );
  });

  it('passes a query without values on', () => {
    const sent = vi.spyOn(Client.prototype, 'query').mockReturnValue();

    new StorableClient().query('commit');

    expect(sent).toHaveBeenCalledExactlyOnceWith(
      'commit',
      undefined,
      undefined,
    );
  });
});
