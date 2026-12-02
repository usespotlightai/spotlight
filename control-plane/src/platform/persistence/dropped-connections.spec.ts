import { EventEmitter } from 'node:events';

import { guardConnections } from '@platform/persistence/dropped-connections';
import { type Client, Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A client that connects at once and never reaches a server, so the pool's own checkout runs.
class OfflineClient extends EventEmitter {
  readonly host = 'db.internal';
  readonly database = 'spotlight';
  _queryable = true;
  _ending = false;

  connect(done: (error?: Error) => void): void {
    setImmediate(() => done());
  }

  end(done?: () => void): Promise<void> {
    this._ending = true;
    done?.();
    return Promise.resolve();
  }
}

// The pool needs only the part of a client that it uses itself.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const OfflinePgClient = OfflineClient as unknown as typeof Client;

const pools: Pool[] = [];

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

const guarded = (onError = vi.fn()) => {
  const pool = guardConnections(new Pool({ Client: OfflinePgClient }), onError);
  pools.push(pool);
  return { pool, onError };
};

const drop = (client: EventEmitter): Error => {
  const error = new Error('Connection terminated unexpectedly');
  client.emit('error', error);
  return error;
};

describe('guardConnections', () => {
  it('reports a dropped client that a transaction holds, instead of ending the process', async () => {
    const { pool, onError } = guarded();
    const client = await pool.connect();

    const error = drop(client);

    expect(onError).toHaveBeenCalledWith(error, {
      host: 'db.internal',
      database: 'spotlight',
    });
    client.release();
  });

  it('leaves no client without an error listener while it is held', async () => {
    const { pool } = guarded();
    const clients = await Promise.all([pool.connect(), pool.connect()]);

    expect(clients.map((client) => client.listenerCount('error'))).toEqual([
      1, 1,
    ]);
    for (const client of clients) {
      client.release();
    }
  });

  it('reports each dropped client once, though it emits more than one error', async () => {
    const { pool, onError } = guarded();
    const client = await pool.connect();

    const first = drop(client);
    drop(client);

    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(first, expect.anything());
    client.release();
  });

  it('reports an idle client that drops once, and the pool discards it', async () => {
    const { pool, onError } = guarded();
    const client = await pool.connect();
    client.release();

    drop(client);

    expect(onError).toHaveBeenCalledOnce();
    expect(pool.totalCount).toBe(0);
  });

  it('discards a held client that dropped when it is released, and connects a new one', async () => {
    const { pool } = guarded();
    const dropped = await pool.connect();
    drop(dropped);
    Object.assign(dropped, { _queryable: false });
    dropped.release();

    const next = await pool.connect();

    expect(next).not.toBe(dropped);
    expect(pool.totalCount).toBe(1);
    next.release();
  });
});
