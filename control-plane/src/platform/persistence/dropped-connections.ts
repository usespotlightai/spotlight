import type { Pool } from 'pg';

interface DroppedConnection {
  readonly host: string;
  readonly database: string | undefined;
}

export type PoolErrorHandler = (
  error: Error,
  dropped: DroppedConnection,
) => void;

// pg-pool listens for errors only on its idle clients. A client that a query or a transaction holds
// emits 'error' on itself when its connection drops, and an 'error' event with no listener ends the
// process. This listener stays on each client for its full life, so a drop fails only the operation
// that holds the client. The pool discards that client when it is released and connects a new one.
export const guardConnections = (pool: Pool, onError: PoolErrorHandler): Pool =>
  pool
    // The listener of the client already reports an idle client that drops.
    .on('error', () => undefined)
    .on('connect', (client) => {
      let reported = false;

      // A drop can emit more than one error, such as the message of the server and then the closed socket.
      client.on('error', (error) => {
        if (!reported) {
          reported = true;
          onError(error, { host: client.host, database: client.database });
        }
      });
    });
