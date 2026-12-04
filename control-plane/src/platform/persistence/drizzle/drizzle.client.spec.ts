import { EventEmitter } from 'node:events';

import type { Env } from '@platform/config/env.schema';
import {
  createPool,
  createReadPool,
} from '@platform/persistence/drizzle/drizzle.client';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Pool } from 'pg';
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

  it('leaves the session settings alone without the dev clock', () => {
    expect(optionsOf(createPool(env, logger))).not.toHaveProperty('options');
  });

  it('marks every connection for app_now() with the dev clock', () => {
    const dev = { ...env, SPOTLIGHT_DEV_CLOCK: true };
    const main = createPool(dev, logger);

    expect(optionsOf(main).options).toBe('-c spotlight.dev_clock=on');
    expect(optionsOf(createReadPool(dev, main, logger)).options).toBe(
      '-c spotlight.dev_clock=on',
    );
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
