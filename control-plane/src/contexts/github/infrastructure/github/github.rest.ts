import { setTimeout as sleep } from 'node:timers/promises';

import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import { githubQuotas } from '@github/infrastructure/github/github-quotas';
import { BackgroundWork } from '@platform/workers/background-work';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';

const API = 'https://api.github.com';

export const TIMEOUT_MS = 30_000;

const TOO_MANY = 429;

const FORBIDDEN = 403;

const SERVER_ERROR = 500;

interface GitHubError {
  readonly message?: string;
  readonly errors?: { readonly message?: string }[];
}

// GitHub asks a client it limited for a moment to wait at least a minute.
const LIMITED_WAIT_MS = 60_000;

const requestOf = (path: string, init: RequestInit): string =>
  `${init.method ?? 'GET'} ${path}`;

/** Background work calls GitHub only while the installation's allowance keeps enough for live work, and live work only while some is left; each waits for the reset otherwise. */
export const call = async (
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> => {
  const kept = BackgroundWork.running
    ? githubQuotas.keepingBackground(token, new Date())
    : githubQuotas.keepingLive(token, new Date());

  if (kept) {
    throw new UpstreamLimitError(requestOf(path, init), kept.resetsAt);
  }

  const response = await fetched(path, token, init);

  githubQuotas.heard(token, response.headers, new Date());

  return response;
};

const fetched = (
  path: string,
  token: string,
  init: RequestInit,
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
    throw new GitHubUnansweredError(requestOf(path, init), error);
  });

export const PASSING_FAILURE_WAITS_MS = [250, 1_000] as const;

const PASSING_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504]);

const timedOut = (error: GitHubUnansweredError): boolean =>
  error.cause instanceof Error && error.cause.name === 'TimeoutError';

const failedInPassing = (error: unknown): boolean =>
  error instanceof GitHubUnansweredError && !timedOut(error);

/** Only for a call safe to send twice: a read, an edit that sets a value, or a create GitHub refuses as already done. */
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

      await response.body?.cancel();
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

const limited = (response: Response, body: GitHubError): boolean =>
  response.status === TOO_MANY ||
  (response.status === FORBIDDEN &&
    (headerOf(response.headers, 'x-ratelimit-remaining') === '0' ||
      Boolean(headerOf(response.headers, 'retry-after')) ||
      /rate limit/i.test(body.message ?? '')));

const secondsOf = (raw: string | null | undefined): number | null => {
  const value = Number(raw ?? Number.NaN);

  return Number.isFinite(value) && value >= 0 ? value : null;
};

// When GitHub lets Spotlight call again: the hour's reset once the allowance is spent, else the wait it names, else a minute.
const resetOf = (response: Response, now: Date): Date => {
  const reset = secondsOf(headerOf(response.headers, 'x-ratelimit-reset'));
  const wait = secondsOf(headerOf(response.headers, 'retry-after'));

  if (
    headerOf(response.headers, 'x-ratelimit-remaining') === '0' &&
    reset !== null &&
    reset * 1_000 > now.getTime()
  ) {
    return new Date(reset * 1_000);
  }

  return new Date(
    now.getTime() + (wait === null ? LIMITED_WAIT_MS : wait * 1_000),
  );
};

export const answered = async <T>(
  response: Response,
  operation: string,
): Promise<T> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const body = (await response.json().catch(() => ({}))) as T & GitHubError;

  if (!response.ok && limited(response, body)) {
    throw new UpstreamLimitError(
      operation,
      resetOf(response, new Date()),
      response.status,
    );
  }

  if (!response.ok) {
    throw new UpstreamError(
      operation,
      body.errors?.[0]?.message ?? body.message ?? `${response.status}`,
      response.status,
      response.status >= SERVER_ERROR,
    );
  }

  return body;
};

export const sending = (body: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body),
});
