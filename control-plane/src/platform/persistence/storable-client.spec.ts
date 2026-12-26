import {
  isDatabaseOutage,
  unavailabilityReason,
} from '@platform/persistence/drizzle/violations';
import { StorableClient } from '@platform/persistence/storable-client';
import { Client, Pool } from 'pg';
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

  // Nothing listens on port 1.
  const unreachable = () => new StorableClient({ host: '127.0.0.1', port: 1 });

  it('has a database it cannot reach known as an outage, outside a query as well', async () => {
    const failure = await unreachable()
      .connect()
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(failure).toMatchObject({ code: 'ECONNREFUSED' });
    expect(isDatabaseOutage(failure)).toBe(true);
    expect(unavailabilityReason(failure)).toBe('ECONNREFUSED');
  });

  it('has it known in a pool, which waits for the client in a callback', async () => {
    const pool = new Pool({
      Client: StorableClient,
      host: '127.0.0.1',
      port: 1,
    });
    const failure = await pool.connect().then(
      () => null,
      (error: unknown) => error,
    );

    expect(isDatabaseOutage(failure)).toBe(true);
    await pool.end();
  });
});
