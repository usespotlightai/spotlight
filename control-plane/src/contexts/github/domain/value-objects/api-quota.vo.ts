import { InvalidApiQuotaError } from '@github/domain/exceptions/invalid-api-quota.error';

// Background reads leave this share of the hour's allowance for live work: opening pull requests, pushes and comments.
const LIVE_SHARE = 0.2;

/** GitHub's hourly allowance of API calls for one installation, as its last answer gave it. */
export class ApiQuota {
  private constructor(
    readonly limit: number,
    readonly remaining: number,
    readonly resetsAt: Date,
  ) {}

  static of(input: {
    readonly limit: number;
    readonly remaining: number;
    readonly resetsAt: Date;
  }): ApiQuota {
    const { limit, remaining, resetsAt } = input;

    if (
      !Number.isInteger(limit) ||
      !Number.isInteger(remaining) ||
      limit < 0 ||
      remaining < 0 ||
      Number.isNaN(resetsAt.getTime())
    ) {
      throw new InvalidApiQuotaError(
        `of ${remaining} calls left of ${limit} is not a quota`,
      );
    }

    return new ApiQuota(limit, remaining, resetsAt);
  }

  /** The calls kept for live work, which background reads never spend. */
  get kept(): number {
    return Math.ceil(this.limit * LIVE_SHARE);
  }

  /** Whether a background read may call GitHub now: the allowance reset since, or more than the calls kept for live work remain. */
  sparesBackground(now: Date): boolean {
    return this.resetAt(now) || this.remaining > this.kept;
  }

  resetAt(now: Date): boolean {
    return now.getTime() >= this.resetsAt.getTime();
  }
}
