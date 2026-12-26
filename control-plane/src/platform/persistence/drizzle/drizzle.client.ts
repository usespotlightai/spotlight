import type { DatabaseEnv, Env } from '@platform/config/env.schema';
import {
  guardConnections,
  type PoolErrorHandler,
} from '@platform/persistence/dropped-connections';
import { StorableClient } from '@platform/persistence/storable-client';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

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
  <Schema extends Record<string, unknown>>(
    pool: Pool,
    databaseOn: (client: PoolClient) => NodePgDatabase<Schema>,
  ): NodePgDatabase<Schema>['transaction'] =>
  async (work, config) => {
    const client = await pool.connect();
    const failuresOfWork: unknown[] = [];
    let isUsable = false;

    try {
      const result = await databaseOn(client).transaction(async (tx) => {
        try {
          return await work(tx);
        } catch (error) {
          failuresOfWork.push(error);
          throw error;
        }
      }, config);
      isUsable = true;

      return result;
    } catch (error) {
      // Drizzle throws the error of the work only once it has rolled back. Any other error is of `begin`,
      // `commit` or `rollback`, and then nobody knows what state the connection is in.
      isUsable = failuresOfWork.includes(error);
      throw error;
    } finally {
      client.release(!isUsable);
    }
  };

export const createDatabase = (pool: Pool): DrizzleDatabase =>
  Object.assign(drizzle({ client: pool }), {
    transaction: inOwnClient(pool, (client) => drizzle({ client })),
  });

export const createRelationalDatabase = <
  Schema extends Record<string, unknown>,
>(
  pool: Pool,
  schema: Schema,
): NodePgDatabase<Schema> & { $client: Pool } =>
  Object.assign(drizzle({ client: pool, schema }), {
    transaction: inOwnClient(pool, (client) => drizzle({ client, schema })),
  });
