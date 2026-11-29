import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { isPassThreshold } from '@shared-kernel/domain/value-objects/claim-share';

export class JudgeSettings {
  private constructor(
    readonly claims: readonly string[],
    readonly passThreshold: number,
    readonly rubricVersion: string,
  ) {}

  static of(input: {
    claims: readonly string[];
    passThreshold: number;
    rubricVersion: string;
  }): JudgeSettings {
    if (input.claims.length === 0) {
      throw new InconsistentStateError('judge', 'has no claims');
    }
    if (!isPassThreshold(input.passThreshold)) {
      throw new InconsistentStateError(
        'judge',
        'has a pass threshold that is not above 0 and up to 1',
      );
    }

    return new JudgeSettings(
      [...input.claims],
      input.passThreshold,
      input.rubricVersion,
    );
  }

  equals(other: JudgeSettings): boolean {
    return this.rubricVersion === other.rubricVersion;
  }
}
