import { fieldOf } from '@platform/json/field-of';
import { DrizzleQueryError } from 'drizzle-orm';

export const UNIQUE_VIOLATION = '23505';

export const FOREIGN_KEY_VIOLATION = '23503';

export const RESTRICT_VIOLATION = '23001';

type Raised = { code?: string; constraint?: string } | null;

const raisedBy = (error: unknown): Raised => {
  const raised = fieldOf(error, 'cause') ?? error;

  if (typeof raised !== 'object' || raised === null) {
    return null;
  }

  const code = fieldOf(raised, 'code');
  const constraint = fieldOf(raised, 'constraint');

  return {
    code: typeof code === 'string' ? code : undefined,
    constraint: typeof constraint === 'string' ? constraint : undefined,
  };
};

export const codeOf = (error: unknown): string | undefined =>
  raisedBy(error)?.code;

export const violates = (
  error: unknown,
  code: string,
  constraint: string,
): boolean => {
  const raised = raisedBy(error);

  return (
    raised?.code === code && (raised.constraint ?? '').includes(constraint)
  );
};

const TOO_MANY_CONNECTIONS = '53300';

const POOL_TIMEOUT_MESSAGE = 'timeout exceeded when trying to connect';

const UNAVAILABLE_SQLSTATES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  TOO_MANY_CONNECTIONS,
  '57P01',
  '57P02',
  '57P03',
]);

const CONNECTION_LOSS_MESSAGES = new Set([
  POOL_TIMEOUT_MESSAGE,
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
  // A connection lost inside a transaction: the rollback that follows fails so, and hides why it was lost.
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
]);

// PgBouncer reports its own failures as 08P01, which Postgres uses for a faulty query as well, so only what it says tells them apart. Left out is what a single slow query can cause, such as `query timeout`.
const POOLER_SQLSTATE = '08P01';

const POOLER_LOSS_MESSAGES = [
  'server conn crashed?',
  'server login has been failing',
  'server shutting down',
  'pooler is shutting down',
  'client_login_timeout (server down)',
  'query_wait_timeout',
  'no more connections allowed',
];

const poolerLost = (code: string | null, message: string | null): boolean =>
  code === POOLER_SQLSTATE &&
  message !== null &&
  POOLER_LOSS_MESSAGES.some((each) => message.startsWith(each));

// A disk that is full, memory that ran out, a database that only reads. Whatever is written meets them, though a single large query can cause the first two as well, so they are no unavailable database to report as one.
const REFUSING_SQLSTATES = new Set(['53100', '53200', '25006']);

// What failed to connect, as the error itself says only that something could not be reached.
const failedToConnect = new WeakSet();

export const noteFailedConnection = (error: Error): void => {
  failedToConnect.add(error);
};

const UNREACHABLE_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
]);

const MAX_CAUSE_DEPTH = 10;

type CauseLink = { code?: unknown; message?: unknown; cause?: unknown };

function* causeChain(error: unknown): Generator<CauseLink> {
  for (
    let each = error, depth = 0;
    typeof each === 'object' && each !== null && depth < MAX_CAUSE_DEPTH;
    depth += 1
  ) {
    const link: CauseLink = each;

    yield link;
    each = link.cause;
  }
}

export const connectionsExhausted = (error: unknown): boolean =>
  [...causeChain(error)].some(
    (each) =>
      each.code === TOO_MANY_CONNECTIONS ||
      each.message === POOL_TIMEOUT_MESSAGE,
  );

const textOf = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

export const unavailabilityReason = (error: unknown): string | null => {
  const links = [...causeChain(error)];
  const database = links.findIndex(
    (each) => each instanceof DrizzleQueryError || failedToConnect.has(each),
  );

  for (const [at, each] of links.entries()) {
    const code = textOf(each.code);
    const message = textOf(each.message);

    if (code !== null && UNAVAILABLE_SQLSTATES.has(code)) {
      return code;
    }

    if (
      message !== null &&
      (CONNECTION_LOSS_MESSAGES.has(message) || poolerLost(code, message))
    ) {
      return message;
    }

    if (
      database !== -1 &&
      at >= database &&
      code !== null &&
      UNREACHABLE_CODES.has(code)
    ) {
      return code;
    }
  }

  return null;
};

/** Whether an error of this class is anywhere among the causes. */
export const causedBy = (
  error: unknown,
  kind: abstract new (...args: never[]) => Error,
): boolean => [...causeChain(error)].some((each) => each instanceof kind);

/** Whether the database, and not the work itself, is why it failed. */
export const isDatabaseOutage = (error: unknown): boolean =>
  unavailabilityReason(error) !== null ||
  [...causeChain(error)].some(
    (each) =>
      failedToConnect.has(each) ||
      REFUSING_SQLSTATES.has(textOf(each.code) ?? ''),
  );
