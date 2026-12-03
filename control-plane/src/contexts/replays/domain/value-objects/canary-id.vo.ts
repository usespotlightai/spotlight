import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class CanaryId {
  private readonly kind = 'canary';

  private constructor(readonly value: string) {}

  static of(value: string): CanaryId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('canary');
    }
    return new CanaryId(value);
  }

  equals(other: CanaryId): boolean {
    return other instanceof CanaryId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
