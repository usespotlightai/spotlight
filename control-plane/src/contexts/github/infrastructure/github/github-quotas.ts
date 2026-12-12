import { ApiQuota } from '@github/domain/value-objects/api-quota.vo';

const HOUR_MS = 60 * 60_000;

// The allowance Spotlight's calls use; search and GraphQL have their own.
const CORE = 'core';

type Headers = Partial<Pick<globalThis.Headers, 'get'>> | undefined;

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

/** What GitHub last said of each installation's hourly allowance, by the token Spotlight calls it with; held in memory only, as the tokens themselves are. */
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
    this.#quotas.set(token, quota.heardBeside(this.#quotas.get(token) ?? null));
  }

  /** The quota that keeps a background read from calling GitHub now, or null when it may. */
  keepingBackground(token: string, now: Date): ApiQuota | null {
    const quota = this.#quotas.get(token);

    return quota && !quota.sparesBackground(now) ? quota : null;
  }

  /** The quota that keeps a live call from GitHub now because GitHub said it is spent until its reset, or null when it may. */
  keepingLive(token: string, now: Date): ApiQuota | null {
    const quota = this.#quotas.get(token);

    return quota?.spent(now) ? quota : null;
  }
}

export const githubQuotas = new GitHubQuotas();
