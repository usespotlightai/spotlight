import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class CorrectionId {
  private readonly kind = 'correction';

  private constructor(readonly value: string) {}

  static of(value: string): CorrectionId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('correction');
    }
    return new CorrectionId(value);
  }

  equals(other: CorrectionId): boolean {
    return other instanceof CorrectionId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
