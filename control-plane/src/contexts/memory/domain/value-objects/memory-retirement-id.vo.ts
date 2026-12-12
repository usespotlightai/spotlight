import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class MemoryRetirementId {
  private readonly kind = 'memory-retirement';

  private constructor(readonly value: string) {}

  static of(value: string): MemoryRetirementId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('memory retirement');
    }
    return new MemoryRetirementId(value);
  }

  equals(other: MemoryRetirementId): boolean {
    return other instanceof MemoryRetirementId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
