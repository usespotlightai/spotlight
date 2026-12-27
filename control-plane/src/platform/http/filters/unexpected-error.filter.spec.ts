import type { AbstractHttpAdapter, HttpAdapterHost } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { UnexpectedErrorFilter } from '@platform/http/filters/unexpected-error.filter';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

const answerTo = (exception: unknown) => {
  const headers = new Map<string, string>();
  const reply = vi.fn<AbstractHttpAdapter['reply']>();
  const count = vi.fn<TelemetryPort['count']>();
  const report = vi.fn();
  const host = new ExecutionContextHost([{ method: 'POST', url: '/api' }, {}]);
  host.setType('http');

  new UnexpectedErrorFilter(
    partial<HttpAdapterHost>({
      httpAdapter: partial<AbstractHttpAdapter>({
        isHeadersSent: () => false,
        setHeader: (_: unknown, name: string, value: string) =>
          headers.set(name, value),
        reply,
      }),
    }),
    partial<LoggerPort>({ error: vi.fn() }),
    { report },
    partial<TelemetryPort>({ count }),
  ).catch(exception, host);

  return { status: reply.mock.calls[0]?.[2], headers, count, report };
};

const NO_CONNECTION = new Error('timeout exceeded when trying to connect');

describe('UnexpectedErrorFilter', () => {
  it.each([
    ['no connection for a transaction', NO_CONNECTION],
    [
      'no connection for a query',
      new DrizzleQueryError('select 1', [], NO_CONNECTION),
    ],
    [
      'a database with no connection left',
      Object.assign(new Error('slots'), { code: '53300' }),
    ],
  ])('says to try again on %s', (_, exception) => {
    const { status, headers, count, report } = answerTo(exception);

    expect(status).toBe(503);
    expect(headers.get('Retry-After')).toBe('5');
    expect(count).toHaveBeenCalledWith('spotlight_db_connection_refused_total');
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ cause: exception }),
      { source: 'db.pool_exhausted' },
    );
  });

  it('answers any other error as a failure of the server', () => {
    const { status, headers, count } = answerTo(new Error('boom'));

    expect(status).toBe(500);
    expect(headers.has('Retry-After')).toBe(false);
    expect(count).not.toHaveBeenCalled();
  });
});
