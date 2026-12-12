import { createHash } from 'node:crypto';

import { ApiQuota } from '@github/domain/value-objects/api-quota.vo';

const HOUR_MS = 60 * 60_000;

// The allowance Spotlight's calls use; search and GraphQL have their own.
const CORE = 'core';

type Headers = Partial<Pick<globalThis.Headers, 'get'>> | undefined;

const keyOf = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const numberOf = (headers: Headers, name: string): number | null => {
  const raw = headers?.get?.(name);
  const value = raw === null || raw === undefined ? Number.NaN : Number(raw);

  return Number.isInteger(value) && value >= 0 ? value : null;
};

const quotaOf = (headers: Headers): ApiQuota | null => {
  const resource = headers?.get?.('x-ratelimit-resource');
  const limit = numberOf(headers, 'x-ratelimit-limit');
  const remaining = numberOf(headers, 'x-ratelimit-remaining');
  const reset = numberOf(headers, 'x-ratelimit-reset');

  if (
    (resource !== null && resource !== undefined && resource !== CORE) ||
    limit === null ||
    remaining === null ||
    reset === null
  ) {
    return null;
  }

  return ApiQuota.of({ limit, remaining, resetsAt: new Date(reset * 1_000) });
};

/** What GitHub last said of each installation's hourly allowance, by the token Spotlight calls it with. */
class GitHubQuotas {
  readonly #quotas = new Map<string, ApiQuota>();

  heard(token: string, headers: Headers, now: Date): void {
    const quota = quotaOf(headers);

    if (!quota) {
      return;
    }

    for (const [key, each] of this.#quotas) {
      if (now.getTime() - each.resetsAt.getTime() > HOUR_MS) {
        this.#quotas.delete(key);
      }
    }
    this.#quotas.set(keyOf(token), quota);
  }

  /** The quota that keeps a background read from calling GitHub now, or null when it may. */
  keepingBackground(token: string, now: Date): ApiQuota | null {
    const quota = this.#quotas.get(keyOf(token));

    return quota && !quota.sparesBackground(now) ? quota : null;
  }
}

export const githubQuotas = new GitHubQuotas();
