import {
  connectionsExhausted,
  isDatabaseOutage,
  unavailabilityReason,
} from '@platform/persistence/drizzle/violations';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

const pgError = (code: string): Error =>
  Object.assign(new Error('pg'), { code });

const poolerError = (message: string) =>
  Object.assign(new Error(message), { code: '08P01' });

const queryError = (cause: Error): DrizzleQueryError =>
  new DrizzleQueryError('select 1', [], cause);

describe('connectionsExhausted', () => {
  it('stops on a cyclic cause chain', () => {
    const error: { cause?: unknown } = {};
    error.cause = error;

    expect(connectionsExhausted(error)).toBe(false);
  });

  it('finds a wrapped refusal', () => {
    expect(connectionsExhausted({ cause: { code: '53300' } })).toBe(true);
  });
});

describe('unavailabilityReason', () => {
  it.each([
    ['too many connections', '53300'],
    ['an admin shutdown', '57P01'],
    ['a connection failure', '08006'],
  ])('gives the SQLSTATE of %s', (_, code) => {
    expect(unavailabilityReason(queryError(pgError(code)))).toBe(code);
  });

  it.each([
    'Connection terminated unexpectedly',
    'Connection terminated due to connection timeout',
    'timeout exceeded when trying to connect',
    'Client has encountered a connection error and is not queryable',
    'Client was closed and is not queryable',
  ])('gives the message of a dropped pool connection: %s', (message) => {
    expect(unavailabilityReason(queryError(new Error(message)))).toBe(message);
  });

  it('gives a network code under a failed query', () => {
    expect(unavailabilityReason(queryError(pgError('ECONNRESET')))).toBe(
      'ECONNRESET',
    );
  });

  it('ignores a network code outside a query', () => {
    expect(unavailabilityReason(pgError('ECONNRESET'))).toBeNull();
  });

  it.each([
    'server conn crashed?',
    'server login has been failing, cached error: connect failed (server_login_retry)',
    'server shutting down',
    'pooler is shutting down',
    'client_login_timeout (server down)',
    'query_wait_timeout',
    'no more connections allowed (max_client_conn)',
  ])('gives what PgBouncer says when it has no database: %s', (message) => {
    expect(unavailabilityReason(queryError(poolerError(message)))).toBe(
      message,
    );
  });

  it.each([
    'bind message supplies 1 parameters, but prepared statement "" requires 2',
    'query timeout',
  ])('ignores the same code for a fault of the query: %s', (message) => {
    expect(unavailabilityReason(queryError(poolerError(message)))).toBeNull();
  });

  it.each(['23505', '08P01', '53200', '53100', '25006'])(
    'ignores %s, which the query itself can cause',
    (code) => {
      expect(unavailabilityReason(queryError(pgError(code)))).toBeNull();
    },
  );

  it('stops on a cyclic cause chain', () => {
    const error: { cause?: unknown } = {};
    error.cause = error;

    expect(unavailabilityReason(error)).toBeNull();
  });
});

describe('isDatabaseOutage', () => {
  it.each(['53300', '53100', '53200', '25006', 'ECONNREFUSED'])(
    'takes %s of a query for one, also behind another error',
    (code) => {
      expect(isDatabaseOutage({ cause: queryError(pgError(code)) })).toBe(true);
    },
  );

  it.each([queryError(pgError('23514')), pgError('ECONNREFUSED'), 'no'])(
    'takes no other failure for one',
    (error) => {
      expect(isDatabaseOutage(error)).toBe(false);
    },
  );
});
