import { setTimeout as sleep } from 'node:timers/promises';

import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';

const API = 'https://api.github.com';

const TIMEOUT_MS = 30_000;

const TOO_MANY = 429;

const FORBIDDEN = 403;

const SERVER_ERROR = 500;

interface GitHubError {
  readonly message?: string;
  readonly errors?: { readonly message?: string }[];
}

export const call = (
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> =>
  fetch(`${API}${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      ...Object.fromEntries(new Headers(init.headers)),
    },
  }).catch((error: unknown) => {
    throw new GitHubUnansweredError(`${init.method ?? 'GET'} ${path}`, error);
  });

// How long to wait before each retry of a call GitHub failed in passing: a 5xx
// from its edge, or a dropped connection. Short and bounded, so an agent's tool
// call still answers quickly.
const PASSING_FAILURE_WAITS_MS = [250, 1_000] as const;

const PASSING_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504]);

const timedOut = (error: GitHubUnansweredError): boolean =>
  error.cause instanceof Error && error.cause.name === 'TimeoutError';

const failedInPassing = (error: unknown): boolean =>
  error instanceof GitHubUnansweredError && !timedOut(error);

// Like call, but sends again, a bounded number of times, where GitHub failed in
// passing. Only for a call that is safe to send twice: a read, an edit that
// sets a value, or a create that GitHub refuses as already done.
export const callRetrying = async (
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> => {
  for (const wait of PASSING_FAILURE_WAITS_MS) {
    try {
      const response = await call(path, token, init);

      if (!PASSING_STATUSES.has(response.status)) {
        return response;
      }
    } catch (error) {
      if (!failedInPassing(error)) {
        throw error;
      }
    }

    await sleep(wait);
  }

  return call(path, token, init);
};

const headerOf = (
  headers: Partial<Pick<Headers, 'get'>> | undefined,
  name: string,
): string | null | undefined => headers?.get?.(name);

const retryable = (response: Response, body: GitHubError): boolean => {
  const rateLimited =
    headerOf(response.headers, 'x-ratelimit-remaining') === '0' ||
    Boolean(headerOf(response.headers, 'retry-after')) ||
    /rate limit/i.test(body.message ?? '');

  return (
    response.status === TOO_MANY ||
    response.status >= SERVER_ERROR ||
    (response.status === FORBIDDEN && rateLimited)
  );
};

export const answered = async <T>(
  response: Response,
  operation: string,
): Promise<T> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const body = (await response.json().catch(() => ({}))) as T & GitHubError;

  if (!response.ok) {
    throw new UpstreamError(
      operation,
      body.errors?.[0]?.message ?? body.message ?? `${response.status}`,
      response.status,
      retryable(response, body),
    );
  }

  return body;
};

export const sending = (body: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body),
});
