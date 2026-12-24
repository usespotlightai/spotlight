import { createServer, type Server } from 'node:http';

import { noteRefusal, type Refusal } from '@platform/http/refusal';
import { buildLogging } from '@platform/logging/logger.config';
import { portOf } from '@platform/testing/port-of.fake-spec';
import { DrizzleQueryError } from 'drizzle-orm';
import pinoHttp from 'pino-http';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const SESSION_TOKEN = 'super-secret-session-token-value';
const SESSION_COOKIE = `better-auth.session_token=${SESSION_TOKEN}`;

type Captured = { lines: Record<string, unknown>[]; raw: string };

const ISSUED_TOKEN = 'issued-token-never-logged-0123456789abcdef';

const ISSUED_HEADERS = [
  'spotlight-egress-token',
  'spotlight-pool-token',
  'spotlight-workspace-token',
];

async function request(
  path: string,
  headers: Record<string, string> = {},
  through: 'module' | 'auth' = 'module',
  refusal?: Refusal,
): Promise<Captured> {
  const chunks: string[] = [];
  const { params, httpLogger } = buildLogging(
    { NODE_ENV: 'test', LOG_LEVEL: 'info' },
    {
      write: (chunk: string) => {
        chunks.push(chunk);
      },
    },
  );

  const options = params.pinoHttp;
  if (options === undefined || Array.isArray(options) || 'write' in options) {
    throw new Error('expected pino-http options');
  }
  const middleware = through === 'auth' ? httpLogger : pinoHttp(options);

  const server: Server = createServer();
  const responded = new Promise<void>((resolve) => {
    server.on('request', (req, res) => {
      middleware(req, res, () => undefined);
      res.on('close', resolve);
      req.log.info('handling request');
      res.setHeader('set-cookie', `${SESSION_COOKIE}; Path=/; HttpOnly`);
      for (const issued of ISSUED_HEADERS) {
        res.setHeader(issued, ISSUED_TOKEN);
      }
      res.setHeader(
        'location',
        `https://files.example/a?X-Amz-Signature=${ISSUED_TOKEN}`,
      );
      if (refusal) {
        noteRefusal(res, refusal);
        res.statusCode = 403;
      }
      res.end('ok');
    });
  });

  try {
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const port = portOf(server);
    await Promise.all([
      fetch(`http://127.0.0.1:${port}${path}`, { headers }),
      responded,
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const raw = chunks.join('');
  return {
    raw,
    lines: chunks.map((chunk) =>
      z.record(z.string(), z.unknown()).parse(JSON.parse(chunk)),
    ),
  };
}

describe('logger config', () => {
  it('never writes session cookies, authorization headers, secret headers or tokens it issues', async () => {
    const { raw, lines } = await request('/api', {
      cookie: SESSION_COOKIE,
      authorization: `Bearer ${SESSION_TOKEN}`,
      'x-hook-token': SESSION_TOKEN,
      referer: `https://app.example/invites/${SESSION_TOKEN}`,
      'user-agent': 'curl/8',
    });

    expect(raw).not.toContain(SESSION_TOKEN);
    expect(raw).not.toContain(ISSUED_TOKEN);
    expect(lines[lines.length - 1]).toMatchObject({
      req: { headers: { 'user-agent': 'curl/8' } },
      res: { headers: { 'x-request-id': expect.any(String) as unknown } },
    });
  });

  it('logs method, path, status and duration for each request', async () => {
    const { lines } = await request('/api');
    if (lines.length === 0) throw new Error('expected a log line');
    const completed = lines[lines.length - 1];

    expect(completed).toMatchObject({
      req: { method: 'GET' },
      path: '/api',
      res: { statusCode: 200 },
    });
    expect(completed.responseTime).toBeTypeOf('number');
  });

  it('never writes the query string of a request', async () => {
    const { raw, lines } = await request('/api?token=query-secret&name=quinoa');

    expect(raw).not.toContain('query-secret');
    expect(raw).not.toContain('quinoa');
    expect(lines[lines.length - 1]).toMatchObject({ path: '/api' });
  });

  it('names the reason a request was refused', async () => {
    const { lines } = await request('/api', {}, 'module', {
      type: 'urn:spotlight:problem:version-conflict',
      error: 'ProblemException',
    });

    expect(lines[lines.length - 1]).toMatchObject({
      res: { statusCode: 403 },
      refusal: {
        type: 'urn:spotlight:problem:version-conflict',
        error: 'ProblemException',
      },
    });
  });

  it('tags every line of a request with the same request id', async () => {
    const { lines } = await request('/api');
    const ids = lines.map((line) => line.reqId);

    expect(lines.length).toBeGreaterThan(1);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBeTypeOf('string');
  });

  it('adopts the trace id the proxy issued', async () => {
    const traceId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const { lines } = await request('/api', {
      traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
    });

    expect(lines[0].reqId).toBe(traceId);
  });

  it.each([
    ['malformed', 'not-a-traceparent'],
    ['injected text', `00-${'a'.repeat(32)}-00f067aa0ba902b7-01 rogue`],
    ['wrong trace id length', '00-abcdef-00f067aa0ba902b7-01'],
    ['the all-zero trace id', `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`],
  ])('falls back to a generated id given %s', async (_name, traceparent) => {
    const { lines } = await request('/api', { traceparent });
    const reqId = lines[0].reqId;

    expect(reqId).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/,
    );
  });

  it('sends the auth wrapper to the same sink as the module logger', async () => {
    const { lines } = await request('/api/auth/get-session', {}, 'auth');

    expect(lines[lines.length - 1]).toMatchObject({
      req: { method: 'GET' },
      path: '/api/auth/get-session',
      res: { statusCode: 200 },
    });
    expect(lines[0].reqId).toBeTypeOf('string');
  });

  it('does not log liveness probes', async () => {
    const { lines } = await request('/api/health');

    expect(lines.map((line) => line.msg)).toEqual(['handling request']);
  });

  it('writes the message and stack of an error logged under error or err', () => {
    const chunks: string[] = [];
    const { httpLogger } = buildLogging(
      { NODE_ENV: 'test', LOG_LEVEL: 'info' },
      {
        write: (chunk: string) => {
          chunks.push(chunk);
        },
      },
    );

    httpLogger.logger.warn(
      { error: new TypeError('reading trim'), setId: 'set_1' },
      'failed',
    );
    httpLogger.logger.warn({ err: new Error('boom') }, 'failed');

    const [byError, byErr] = chunks.map((each) =>
      z.record(z.string(), z.unknown()).parse(JSON.parse(each)),
    );

    expect(byError).toMatchObject({
      setId: 'set_1',
      error: { type: 'TypeError', message: 'reading trim' },
    });
    expect(JSON.stringify(byError)).toContain('at ');
    expect(byErr).toMatchObject({ err: { message: 'boom' } });
  });

  it('writes a line for an error that cannot be serialized, still without the parameters of a query', () => {
    const chunks: string[] = [];
    const { httpLogger } = buildLogging(
      { NODE_ENV: 'test', LOG_LEVEL: 'info' },
      {
        write: (chunk: string) => {
          chunks.push(chunk);
        },
      },
    );

    httpLogger.logger.warn({ err: Object.freeze(new Error('boom')) }, 'failed');
    httpLogger.logger.warn(
      {
        err: Object.freeze(
          new DrizzleQueryError(
            'select $1',
            [`stored stack\n    at ${SESSION_TOKEN}`],
            new Error('no connection'),
          ),
        ),
      },
      'failed',
    );

    expect(JSON.parse(chunks[0] ?? '{}')).toMatchObject({
      msg: 'failed',
      err: { type: 'Error', message: 'boom' },
    });
    expect(JSON.parse(chunks[1] ?? '{}')).toMatchObject({
      msg: 'failed',
      err: { message: 'An error that cannot be read' },
    });
    expect(chunks.join('')).not.toContain(SESSION_TOKEN);
  });

  it('never writes the parameters of a failed query, whose values can be secrets', () => {
    const chunks: string[] = [];
    const { httpLogger } = buildLogging(
      { NODE_ENV: 'test', LOG_LEVEL: 'info' },
      {
        write: (chunk: string) => {
          chunks.push(chunk);
        },
      },
    );
    const failed = new DrizzleQueryError(
      'insert into "secret" values ($1, $2)',
      ['secret_1', SESSION_TOKEN],
      new Error('duplicate key value violates unique constraint'),
    );

    httpLogger.logger.warn({ error: failed }, 'failed');
    httpLogger.logger.warn(
      { err: Object.assign(new Error('could not save'), { cause: failed }) },
      'failed',
    );

    const logged = z.object({
      type: z.string(),
      message: z.string(),
      params: z.unknown().optional(),
    });
    const byError = z
      .object({ error: logged })
      .parse(JSON.parse(chunks[0] ?? '{}')).error;
    const byErr = z
      .object({ err: logged })
      .parse(JSON.parse(chunks[1] ?? '{}')).err;

    expect(chunks.join('')).not.toContain(SESSION_TOKEN);
    expect(byError.type).toBe('DrizzleQueryError');
    expect(byError.message).toBe(
      'Failed query: insert into "secret" values ($1, $2)\nparams: [redacted]: duplicate key value violates unique constraint',
    );
    expect(byError.params).toBe('[redacted]');
    expect(byErr.message).toContain('params: [redacted]');
  });
});
