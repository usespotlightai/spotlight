import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class MemoryProposalId {
  private readonly kind = 'memory-proposal';

  private constructor(readonly value: string) {}

  static of(value: string): MemoryProposalId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('memory proposal');
    }
    return new MemoryProposalId(value);
  }

  equals(other: MemoryProposalId): boolean {
    return other instanceof MemoryProposalId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
