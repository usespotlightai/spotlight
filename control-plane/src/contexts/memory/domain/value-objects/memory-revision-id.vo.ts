import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class MemoryRevisionId {
  private readonly kind = 'memory-revision';

  private constructor(readonly value: string) {}

  static of(value: string): MemoryRevisionId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('memory revision');
    }
    return new MemoryRevisionId(value);
  }

  equals(other: MemoryRevisionId): boolean {
    return other instanceof MemoryRevisionId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
