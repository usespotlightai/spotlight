import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class JudgeProposalId {
  private readonly kind = 'judge-proposal';

  private constructor(readonly value: string) {}

  static of(value: string): JudgeProposalId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('judge proposal');
    }
    return new JudgeProposalId(value);
  }

  equals(other: JudgeProposalId): boolean {
    return other instanceof JudgeProposalId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
