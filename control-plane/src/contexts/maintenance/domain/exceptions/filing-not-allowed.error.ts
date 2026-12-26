import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class FilingNotAllowedError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'Only members of the team and workspace admins can file its patterns.',
    );
    this.name = 'FilingNotAllowedError';
  }
}
