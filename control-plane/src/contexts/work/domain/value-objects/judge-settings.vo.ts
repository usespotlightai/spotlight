import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  isMustHoldAmong,
  isPassThreshold,
} from '@shared-kernel/domain/value-objects/claim-share';

export class JudgeSettings {
  private constructor(
    readonly claims: readonly string[],
    readonly passThreshold: number,
    readonly rubricVersion: string,
    // Undefined on settings in a payload written before claims could be must-hold.
    private readonly mustHoldClaims: readonly string[] | undefined,
  ) {}

  static of(input: {
    claims: readonly string[];
    passThreshold: number;
    mustHold?: readonly string[];
    rubricVersion: string;
  }): JudgeSettings {
    const mustHold = input.mustHold ?? [];

    if (input.claims.length === 0) {
      throw new InconsistentStateError('judge', 'has no claims');
    }
    if (!isPassThreshold(input.passThreshold)) {
      throw new InconsistentStateError(
        'judge',
        'has a pass threshold that is not above 0 and up to 1',
      );
    }
    if (!isMustHoldAmong(input.claims, mustHold)) {
      throw new InconsistentStateError(
        'judge',
        'has must-hold claims that are not its claims',
      );
    }

    return new JudgeSettings(
      [...input.claims],
      input.passThreshold,
      input.rubricVersion,
      [...mustHold],
    );
  }

  /** The claims a run must meet whatever the pass threshold. */
  get mustHold(): readonly string[] {
    return this.mustHoldClaims ?? [];
  }

  equals(other: JudgeSettings): boolean {
    return this.rubricVersion === other.rubricVersion;
  }
}
