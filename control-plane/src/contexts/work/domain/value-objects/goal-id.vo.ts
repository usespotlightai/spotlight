import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class GoalId {
  private readonly kind = 'goal';

  private constructor(readonly value: string) {}

  static of(value: string): GoalId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('goal');
    }

    return new GoalId(value);
  }

  equals(other: GoalId): boolean {
    return other instanceof GoalId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
