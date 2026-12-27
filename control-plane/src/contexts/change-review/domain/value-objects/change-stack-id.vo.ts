import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class ChangeStackId {
  private readonly kind = 'change-stack';

  private constructor(readonly value: string) {}

  static of(value: string): ChangeStackId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('change stack');
    }
    return new ChangeStackId(value);
  }

  /** The stack of what one attempt of a run changed in one repository, however often the runner hands it over. */
  static ofHandOver(from: {
    readonly runId: RunId;
    readonly attempt: number;
    readonly repository: string;
  }): ChangeStackId {
    return ChangeStackId.of(
      `${from.runId.value}-${from.attempt}-${from.repository}`,
    );
  }

  equals(other: ChangeStackId): boolean {
    return other instanceof ChangeStackId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
