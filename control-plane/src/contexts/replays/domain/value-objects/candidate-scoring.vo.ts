import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

export class CandidateScoring {
  private constructor(
    readonly checksChanges: boolean,
    readonly judge: JudgeCriteria,
    readonly rubricVersion: RubricVersion | null,
  ) {}

  static of(input: {
    checksChanges: boolean;
    judge: JudgeCriteria;
    rubricVersion: RubricVersion | null;
  }): CandidateScoring {
    if ((input.judge.claims.length === 0) !== (input.rubricVersion === null)) {
      throw new InvalidCandidateError(
        'rubric version must be set only when the judge has claims',
      );
    }

    return new CandidateScoring(
      input.checksChanges,
      input.judge,
      input.rubricVersion,
    );
  }

  equals(other: CandidateScoring): boolean {
    return (
      this.checksChanges === other.checksChanges &&
      this.judge.equals(other.judge) &&
      this.rubricVersion === other.rubricVersion
    );
  }
}
