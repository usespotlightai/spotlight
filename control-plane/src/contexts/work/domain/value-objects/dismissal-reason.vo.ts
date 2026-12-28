import { InvalidDismissalReasonError } from '@work/domain/exceptions/invalid-dismissal-reason.error';

const MAX_LENGTH = 500;

/** Why a person turned a proposal down. Agents read it before they propose something similar. */
export class DismissalReason {
  private constructor(readonly value: string) {}

  static of(raw: string): DismissalReason {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidDismissalReasonError('must not be empty');
    }

    if (trimmed.length > MAX_LENGTH) {
      throw new InvalidDismissalReasonError(
        `must be at most ${MAX_LENGTH} characters`,
      );
    }

    return new DismissalReason(trimmed);
  }

  // A person need not give one.
  static fromInput(raw: string | null | undefined): DismissalReason | null {
    return raw === null || raw === undefined || raw.trim() === ''
      ? null
      : DismissalReason.of(raw);
  }

  equals(other: DismissalReason): boolean {
    return this.value === other.value;
  }
}
