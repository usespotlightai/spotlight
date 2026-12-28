import type { INestApplication } from '@nestjs/common';
import {
  PG_POOL,
  READ_PG_POOL,
} from '@platform/persistence/drizzle/drizzle.constants';
import type { Pool, PoolClient } from 'pg';

const socketBytes = (client: PoolClient): number => {
  const connection: unknown = Reflect.get(client, 'connection');
  const stream: unknown =
    typeof connection === 'object' && connection !== null
      ? Reflect.get(connection, 'stream')
      : null;
  const read: unknown =
    typeof stream === 'object' && stream !== null
      ? Reflect.get(stream, 'bytesRead')
      : null;

  if (typeof read !== 'number') {
    throw new Error('A database connection does not count what it reads');
  }

  return read;
};

const isClients = (value: unknown): value is PoolClient[] =>
  Array.isArray(value);

const clientsOf = (pool: Pool): PoolClient[] => {
  const clients: unknown = Reflect.get(pool, '_clients');

  if (!isClients(clients)) {
    throw new Error('A database pool does not tell its connections');
  }

  return clients;
};

/** The bytes this control plane has read from its database, over the connections it has now. */
export const bytesReadBy = (app: INestApplication): number =>
  [...new Set([app.get<Pool>(PG_POOL), app.get<Pool>(READ_PG_POOL)])]
    .flatMap(clientsOf)
    .reduce((total, client) => total + socketBytes(client), 0);
