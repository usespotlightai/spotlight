import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryDecisionNotAllowedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'Only members of the team and workspace admins can decide on its memories.',
    );
    this.name = 'MemoryDecisionNotAllowedError';
  }
}
