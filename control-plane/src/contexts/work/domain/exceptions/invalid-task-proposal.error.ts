import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidTaskProposalError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'InvalidTaskProposalError';
  }
}
