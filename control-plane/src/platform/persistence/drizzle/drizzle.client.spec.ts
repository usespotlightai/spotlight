import { EventEmitter } from 'node:events';

import type { Env } from '@platform/config/env.schema';
import {
  createDatabase,
  createPool,
  createReadPool,
} from '@platform/persistence/drizzle/drizzle.client';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { sql } from 'drizzle-orm';
import { type Client, Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

const env = partial<Env>({
  DATABASE_URL: 'postgres://localhost/main',
  DATABASE_READ_URL: 'postgres://localhost/read',
  DATABASE_POOL_MAX: 7,
  DATABASE_CONNECTION_TIMEOUT_MS: 1_234,
  DATABASE_IDLE_TIMEOUT_MS: 5_678,
});

const logger = partial<LoggerPort>({ warn: vi.fn() });

const pools: Pool[] = [];

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

const optionsOf = (pool: Pool) => {
  pools.push(pool);
  return pool.options;
};

describe('database pools', () => {
  it('limits the main pool from the environment', () => {
    expect(optionsOf(createPool(env, logger))).toMatchObject({
      max: 7,
      connectionTimeoutMillis: 1_234,
      idleTimeoutMillis: 5_678,
    });
  });

  it('limits the read pool from the environment', () => {
    const main = createPool(env, logger);
    pools.push(main);

    expect(optionsOf(createReadPool(env, main, logger))).toMatchObject({
      connectionString: env.DATABASE_READ_URL,
      max: 7,
      connectionTimeoutMillis: 1_234,
      idleTimeoutMillis: 5_678,
    });
  });

  it.each([
    ['main', () => createPool(env, logger)],
    ['read', () => createReadPool(env, createPool(env, logger), logger)],
  ])(
    'logs a dropped connection of the %s pool at warn instead of ending the process',
    (_, open) => {
      const error = new Error('Connection terminated unexpectedly');
      const pool = open();
      pools.push(pool);
      const client = Object.assign(new EventEmitter(), {
        host: 'db.internal',
        database: 'spotlight',
      });

      pool.emit('connect', client);
      client.emit('error', error);
      pool.emit('error', error, client);

      expect(logger.warn).toHaveBeenCalledOnce();
      expect(logger.warn).toHaveBeenCalledWith(
        { err: error, host: 'db.internal', database: 'spotlight' },
        'Database connection dropped',
      );
    },
  );
});

describe('a transaction', () => {
  // A client that never reaches a server, and fails the statements it is told to.
  const databaseFailing = (failing: Map<string, Error>) => {
    const sent: string[][] = [];

    class OfflineClient extends EventEmitter {
      readonly _queryable = true;
      readonly statements: string[] = [];

      connect(done: () => void): void {
        sent.push(this.statements);
        setImmediate(done);
      }

      async query({ text }: { text: string }): Promise<{ rows: unknown[] }> {
        this.statements.push(text);
        const failure = failing.get(text);

        if (failure) {
          throw failure;
        }

        return { rows: [] };
      }

      end(done?: () => void): Promise<void> {
        done?.();
        return Promise.resolve();
      }
    }

    const pool = new Pool({
      // The pool and Drizzle need only this part of a client.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      Client: OfflineClient as unknown as typeof Client,
      max: 1,
      connectionTimeoutMillis: 200,
    });
    pools.push(pool);

    return { db: createDatabase(pool), sent };
  };

  const dropped = () =>
    Object.assign(
      new Error('terminating connection due to administrator command'),
      { code: '57P01' },
    );

  it('that cannot begin leaves its place in the pool to the next one, on a new connection', async () => {
    const failing = new Map([['begin', dropped()]]);
    const { db, sent } = databaseFailing(failing);
    const work = vi.fn(async () => 'done');

    await expect(db.transaction(work)).rejects.toThrow('Failed query');
    expect(work).not.toHaveBeenCalled();
    failing.clear();

    await expect(db.transaction(work)).resolves.toBe('done');
    expect(sent).toEqual([['begin'], ['begin', 'commit']]);
  });

  it('that loses its connection does not leave it to the next one', async () => {
    const failing = new Map([['select 1', dropped()]]);
    const { db, sent } = databaseFailing(failing);

    await expect(
      db.transaction((tx) => tx.execute(sql`select 1`)),
    ).rejects.toThrow('Failed query');
    await db.transaction(async () => undefined);

    expect(sent).toEqual([
      ['begin', 'select 1', 'rollback'],
      ['begin', 'commit'],
    ]);
  });

  it('whose work fails is rolled back, and leaves its connection to the next one', async () => {
    const { db, sent } = databaseFailing(new Map());

    await expect(
      db.transaction(async () => {
        throw new Error('no such task');
      }),
    ).rejects.toThrow('no such task');
    await db.transaction(async () => undefined);

    expect(sent).toEqual([['begin', 'rollback', 'begin', 'commit']]);
  });
});
