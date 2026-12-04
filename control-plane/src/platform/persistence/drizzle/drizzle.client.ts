import type { DatabaseEnv, Env } from '@platform/config/env.schema';
import {
  guardConnections,
  type PoolErrorHandler,
} from '@platform/persistence/dropped-connections';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';

export type DrizzleDatabase = NodePgDatabase;

// app_now() runs ahead only on the connections of a control plane with the dev clock.
const DEV_CLOCK_OPTIONS = '-c spotlight.dev_clock=on';

const poolOptions = (
  env: DatabaseEnv,
  connectionString: string,
  devClock: boolean,
): PoolConfig => ({
  connectionString,
  max: env.DATABASE_POOL_MAX,
  connectionTimeoutMillis: env.DATABASE_CONNECTION_TIMEOUT_MS,
  idleTimeoutMillis: env.DATABASE_IDLE_TIMEOUT_MS,
  ...(devClock ? { options: DEV_CLOCK_OPTIONS } : {}),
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
  devClock = false,
): Pool =>
  guardConnections(
    new Pool(poolOptions(env, connectionString, devClock)),
    onError,
  );

export const createPool = (env: Env, logger: LoggerPort): Pool =>
  openPool(
    env,
    env.DATABASE_URL,
    logPoolError(logger),
    env.SPOTLIGHT_DEV_CLOCK,
  );

export const createReadPool = (
  env: Env,
  pool: Pool,
  logger: LoggerPort,
): Pool =>
  nonEmpty(env.DATABASE_READ_URL)
    ? openPool(
        env,
        env.DATABASE_READ_URL,
        logPoolError(logger),
        env.SPOTLIGHT_DEV_CLOCK,
      )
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
