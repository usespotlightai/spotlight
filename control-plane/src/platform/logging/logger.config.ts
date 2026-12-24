import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { RequestMethod } from '@nestjs/common';
import type { Env } from '@platform/config/env.schema';
import { loggablePath } from '@platform/http/loggable-path';
import { refusalOf } from '@platform/http/refusal';
import { activeTraceId, traceIdOf } from '@platform/http/trace-id';
import { fieldOf } from '@platform/json/field-of';
import { logContext } from '@platform/logging/log-context';
import {
  REDACTED_REQUEST_HEADERS,
  REDACTED_RESPONSE_HEADERS,
} from '@platform/logging/redacted-headers';
import type { Params } from 'nestjs-pino';
import { type DestinationStream, pino } from 'pino';
import pinoHttp, { type HttpLogger, type Options } from 'pino-http';

const REQUEST_ID_HEADER = 'x-request-id';

const REDACT_PATHS = [
  ...REDACTED_REQUEST_HEADERS.map((name) => `req.headers.${name}`),
  ...REDACTED_RESPONSE_HEADERS.map((name) => `res.headers["${name}"]`),
];

const IGNORED_PATHS = ['/api/health', '/api/health/ready'];

// Headers can carry secrets, such as a webhook's shared token or a presigned URL. Lines keep these only.
const LOGGED_REQUEST_HEADERS = [
  'accept',
  'content-length',
  'content-type',
  'traceparent',
  'user-agent',
];

const LOGGED_RESPONSE_HEADERS = [
  'content-length',
  'content-type',
  'etag',
  REQUEST_ID_HEADER,
];

const picked = (
  headers: unknown,
  names: readonly string[],
): Record<string, unknown> | undefined => {
  if (typeof headers !== 'object' || headers === null) {
    return undefined;
  }

  return Object.fromEntries(
    names.flatMap((name) => {
      const value = fieldOf(headers, name);

      return value === undefined ? [] : [[name, value]];
    }),
  );
};

type Routed = IncomingMessage & {
  originalUrl?: string;
  route?: { path?: unknown };
};

const locationOf = (req: IncomingMessage) => {
  const { originalUrl, url, route } = req as Routed;

  return {
    route: typeof route?.path === 'string' ? route.path : undefined,
    path: loggablePath({ url: originalUrl ?? url, route }),
  };
};

const FAILED_QUERY = 'Failed query: ';

const MAX_CAUSE_DEPTH = 5;

// How a failed query spells its parameters in its message, for it and each error that caused it: they can hold secrets and personal data, so a line never shows them (as Sentry does not).
const spelledParamsOf = (error: Error): string[] => {
  const spelled: string[] = [];

  for (
    let each: unknown = error, depth = 0;
    each instanceof Error && depth < MAX_CAUSE_DEPTH;
    depth += 1
  ) {
    const params: unknown = Reflect.get(each, 'params');

    if (Array.isArray(params) && each.message.includes(FAILED_QUERY)) {
      spelled.push(`\nparams: ${String(params)}`);
    }

    each = Reflect.get(each, 'cause');
  }

  return spelled;
};

const readable = (value: unknown, key: string): string | null => {
  try {
    const text: unknown = Reflect.get(Object(value), key);

    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
};

const isStackFrame = (line: string): boolean => /^\s+at /.test(line);

// What can be read of an error that cannot be serialized. Its message and its stack, which begins with the message, stay out when they may spell the parameters of a query.
const unreadableError = (value: unknown): Record<string, string> => {
  const message = readable(value, 'message');
  const stack = readable(value, 'stack') ?? '';
  const isShown =
    message !== null &&
    !message.includes(FAILED_QUERY) &&
    !stack.includes(FAILED_QUERY);

  return {
    type: readable(value, 'name') ?? 'Error',
    message: isShown ? message : 'An error that cannot be read',
    stack: isShown ? stack.split('\n').filter(isStackFrame).join('\n') : '',
  };
};

// An Error's message and stack are not its own enumerable fields, so a line would show one under `error` as `{}`.
const serializedError = (value: unknown): unknown => {
  if (!(value instanceof Error)) {
    return value;
  }

  const serialized = pino.stdSerializers.err(value);
  const spelled = spelledParamsOf(value);

  if (spelled.length === 0) {
    return serialized;
  }

  const unspelled = (text: string): string =>
    spelled.reduce(
      (scrubbed, each) => scrubbed.split(each).join('\nparams: [redacted]'),
      text,
    );

  return {
    ...serialized,
    message: unspelled(serialized.message),
    stack: unspelled(serialized.stack),
    ...('params' in serialized ? { params: '[redacted]' } : {}),
  };
};

// It never throws, because code that has just caught an error logs it before it goes on. pino's own serializer marks the error while it reads it, so it throws for a frozen one, and any reading can throw for a proxy or a getter.
const errorSerializer = (value: unknown): unknown => {
  try {
    return serializedError(value);
  } catch {
    return unreadableError(value);
  }
};

const serializers = { err: errorSerializer, error: errorSerializer };

type LoggerEnv = Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>;

export type Logging = {
  params: Params;
  httpLogger: HttpLogger;
};

function buildOptions(env: LoggerEnv): Options {
  const isDevelopment = env.NODE_ENV === 'development';

  return {
    level: env.LOG_LEVEL,

    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const id = activeTraceId() ?? traceIdOf(req) ?? randomUUID();
      res.setHeader(REQUEST_ID_HEADER, id);
      return id;
    },

    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    // pino-http would run pino's own error serializer before this one, and that one can throw.
    wrapSerializers: false,
    serializers: {
      err: errorSerializer,
      req: pino.stdSerializers.wrapRequestSerializer((req) => ({
        ...req,
        url: undefined,
        query: undefined,
        params: undefined,
        headers: picked(req.headers, LOGGED_REQUEST_HEADERS),
      })),
      res: pino.stdSerializers.wrapResponseSerializer((res) => ({
        ...res,
        headers: picked(res.headers, LOGGED_RESPONSE_HEADERS),
      })),
    },
    customSuccessObject: (
      req: IncomingMessage,
      res: ServerResponse,
      line: Record<string, unknown>,
    ) => {
      const refusal = refusalOf(res);

      return { ...line, ...locationOf(req), ...(refusal ? { refusal } : {}) };
    },
    customErrorObject: (
      req: IncomingMessage,
      _res: ServerResponse,
      _err: Error,
      line: Record<string, unknown>,
    ) => ({ ...line, ...locationOf(req) }),

    autoLogging: {
      ignore: (req: IncomingMessage) => {
        const path = req.url?.split('?')[0];
        return path !== undefined && IGNORED_PATHS.includes(path);
      },
    },

    customLogLevel: (
      _req: IncomingMessage,
      res: ServerResponse,
      err?: Error,
    ) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },

    transport: isDevelopment
      ? {
          target: 'pino-pretty',
          options: {
            singleLine: true,
            translateTime: 'HH:MM:ss.l',
            ignore: 'pid,hostname',
          },
        }
      : undefined,

    quietReqLogger: true,
  };
}

export function buildLogging(
  env: LoggerEnv,
  destination?: DestinationStream,
): Logging {
  const options = buildOptions(env);
  const { level, redact, transport } = options;

  const logger = destination
    ? pino({ level, redact, serializers, mixin: logContext }, destination)
    : pino({ level, redact, serializers, transport, mixin: logContext });

  const shared: Options = { ...options, logger };
  const httpLogger = pinoHttp(shared);

  return {
    params: {
      // The nestjs-pino default `*` becomes `/api/{*path}`. That path does not match `/api` alone.
      forRoutes: [
        { path: '/', method: RequestMethod.ALL },
        { path: '{*path}', method: RequestMethod.ALL },
      ],
      pinoHttp: shared,
    },
    httpLogger,
  };
}
