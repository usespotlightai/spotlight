import type { DatabaseEnv, Env } from '@platform/config/env.schema';
import { unavailabilityReason } from '@platform/persistence/drizzle/violations';
import {
  guardConnections,
  type PoolErrorHandler,
} from '@platform/persistence/dropped-connections';
import { StorableClient } from '@platform/persistence/storable-client';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';

export type DrizzleDatabase = NodePgDatabase;

const poolOptions = (
  env: DatabaseEnv,
  connectionString: string,
): PoolConfig => ({
  Client: StorableClient,
  connectionString,
  max: env.DATABASE_POOL_MAX,
  connectionTimeoutMillis: env.DATABASE_CONNECTION_TIMEOUT_MS,
  idleTimeoutMillis: env.DATABASE_IDLE_TIMEOUT_MS,
});

export const logPoolErrorToStderr: PoolErrorHandler = (error, dropped) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'warn', msg: 'Database connection dropped', err: error.message, ...dropped })}\n`,
  );
};

const logPoolError =
  (logger: LoggerPort): PoolErrorHandler =>
  (error, dropped) =>
    logger.warn({ err: error, ...dropped }, 'Database connection dropped');

export const openPool = (
  env: DatabaseEnv,
  connectionString: string,
  onError: PoolErrorHandler,
): Pool =>
  guardConnections(new Pool(poolOptions(env, connectionString)), onError);

export const createPool = (env: Env, logger: LoggerPort): Pool =>
  openPool(env, env.DATABASE_URL, logPoolError(logger));

export const createReadPool = (
  env: Env,
  pool: Pool,
  logger: LoggerPort,
): Pool =>
  nonEmpty(env.DATABASE_READ_URL)
    ? openPool(env, env.DATABASE_READ_URL, logPoolError(logger))
    : pool;

// Drizzle takes a client from the pool and sends `begin` before its own `try`, so a `begin` that fails
// never gives the client back, and the pool has one client fewer until the process ends.
const inOwnClient =
  (pool: Pool): DrizzleDatabase['transaction'] =>
  async (work, config) => {
    const client = await pool.connect();
    let isLost = false;

    try {
      return await drizzle({ client }).transaction(work, config);
    } catch (error) {
      isLost = unavailabilityReason(error) !== null;
      throw error;
    } finally {
      // The socket of a lost client can close later, and until then the pool would hand it out again.
      client.release(isLost);
    }
  };

export const createDatabase = (pool: Pool): DrizzleDatabase =>
  Object.assign(drizzle({ client: pool }), { transaction: inOwnClient(pool) });

export const createRelationalDatabase = <
  Schema extends Record<string, unknown>,
>(
  pool: Pool,
  schema: Schema,
): NodePgDatabase<Schema> & { $client: Pool } =>
  drizzle({ client: pool, schema });
