import type { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { RunAttempt } from '@change-review/domain/value-objects/run-attempt.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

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
  static ofHandOver(
    { runId, number }: RunAttempt,
    repository: RepositoryName,
  ): ChangeStackId {
    return ChangeStackId.of(`${runId.value}-${number}-${repository.value}`);
  }

  equals(other: ChangeStackId): boolean {
    return other instanceof ChangeStackId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
