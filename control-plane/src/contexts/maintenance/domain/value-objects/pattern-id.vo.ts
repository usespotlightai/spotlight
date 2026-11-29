import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class PatternId {
  private readonly kind = 'pattern';

  private constructor(readonly value: string) {}

  static of(value: string): PatternId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('correction pattern');
    }
    return new PatternId(value);
  }

  equals(other: PatternId): boolean {
    return other instanceof PatternId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
