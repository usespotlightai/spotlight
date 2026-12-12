import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class MemorySetId {
  private readonly kind = 'memory-set';

  private constructor(readonly value: string) {}

  static of(value: string): MemorySetId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('memory set');
    }
    return new MemorySetId(value);
  }

  equals(other: MemorySetId): boolean {
    return other instanceof MemorySetId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
