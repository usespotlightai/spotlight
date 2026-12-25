import type { DatabaseEnv, Env } from '@platform/config/env.schema';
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

export const createDatabase = (pool: Pool): DrizzleDatabase =>
  drizzle({ client: pool });

export const createRelationalDatabase = <
  Schema extends Record<string, unknown>,
>(
  pool: Pool,
  schema: Schema,
): NodePgDatabase<Schema> & { $client: Pool } =>
  drizzle({ client: pool, schema });
