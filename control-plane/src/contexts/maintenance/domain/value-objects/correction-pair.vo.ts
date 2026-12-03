import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const COMMIT = /^[0-9a-f]{7,64}$/;

export const commitOf = (raw: string, what: string): string => {
  const commit = raw.trim().toLowerCase();

  if (!COMMIT.test(commit)) {
    throw new InvalidCorrectionError(`names its ${what} by a commit SHA`);
  }

  return commit;
};

export class CorrectionPair {
  private constructor(
    readonly repository: Repository,
    readonly before: string,
    readonly after: string,
  ) {}

  static of(input: {
    repository: Repository;
    before: string;
    after: string;
  }): CorrectionPair {
    const before = commitOf(input.before, 'agent commit');
    const after = commitOf(input.after, 'corrected commit');

    if (before === after) {
      throw new InvalidCorrectionError(
        'pairs two different commits, the agent one and the corrected one',
      );
    }

    return new CorrectionPair(input.repository, before, after);
  }
}
