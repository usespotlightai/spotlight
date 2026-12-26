import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const COMMIT = /^[0-9a-f]{7,64}$/;

export class PlannedRef {
  private constructor(
    readonly commit: string | null,
    readonly pullRequest: number | null,
  ) {}

  static of(input: {
    commit?: string | null;
    pullRequest?: number | null;
  }): PlannedRef {
    const written = input.commit?.trim().toLowerCase();
    const commit = !nonEmpty(written) ? null : written;
    const pullRequest = input.pullRequest ?? null;

    if (commit !== null && !COMMIT.test(commit)) {
      throw new InvalidCandidateError(
        'commit must be a hex sha of 7 to 64 characters',
      );
    }
    if (
      pullRequest !== null &&
      (!Number.isInteger(pullRequest) || pullRequest < 1)
    ) {
      throw new InvalidCandidateError('pull request must be a number');
    }

    return new PlannedRef(commit, pullRequest);
  }

  get label(): string | null {
    if (this.pullRequest !== null) {
      return `PR #${this.pullRequest}`;
    }

    return this.commit?.slice(0, 7) ?? null;
  }

  withoutPullRequest(): PlannedRef {
    return new PlannedRef(this.commit, null);
  }

  equals(other: PlannedRef): boolean {
    return (
      this.commit === other.commit && this.pullRequest === other.pullRequest
    );
  }
}
