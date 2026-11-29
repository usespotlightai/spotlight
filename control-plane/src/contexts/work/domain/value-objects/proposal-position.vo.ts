import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';

export class ProposalPosition {
  private readonly kind = 'proposal-position';

  private constructor(readonly value: number) {}

  static of(value: number): ProposalPosition {
    if (!Number.isInteger(value) || value < 0) {
      throw new InvalidTaskProposalError(
        `position must be a whole number from 0, not ${value}`,
      );
    }

    return new ProposalPosition(value);
  }

  isBefore(other: ProposalPosition): boolean {
    return this.value < other.value;
  }

  equals(other: ProposalPosition): boolean {
    return other instanceof ProposalPosition && this.value === other.value;
  }
}
