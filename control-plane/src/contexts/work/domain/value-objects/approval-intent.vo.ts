import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { withoutTrailing } from '@shared-kernel/domain/without-end';

export const LONGEST_APPROVAL_INTENT = 500;

export class ApprovalIntent {
  private constructor(readonly value: string) {}

  static from(text: unknown): ApprovalIntent | null {
    if (typeof text !== 'string') {
      return null;
    }

    const line = withoutTrailing(text.replace(/\s+/g, ' ').trim(), /[\s.]/);
    const characters = Array.from(line);

    if (characters.length === 0) {
      return null;
    }

    return new ApprovalIntent(
      characters.length > LONGEST_APPROVAL_INTENT
        ? `${characters
            .slice(0, LONGEST_APPROVAL_INTENT - 1)
            .join('')
            .trimEnd()}…`
        : line,
    );
  }

  static rehydrate(stored: string): ApprovalIntent {
    // A stored intent may end in a space.
    const value = stored.trimEnd();
    const length = Array.from(value).length;

    if (
      length === 0 ||
      length > LONGEST_APPROVAL_INTENT ||
      value.trimStart() !== value
    ) {
      throw new InconsistentStateError(
        'approval intent',
        `is empty, padded or longer than ${LONGEST_APPROVAL_INTENT} characters`,
      );
    }

    return new ApprovalIntent(value);
  }

  equals(other: ApprovalIntent): boolean {
    return this.value === other.value;
  }
}
