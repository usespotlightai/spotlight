import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AssigneeWithoutAccessError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'This person no longer has access to the workspace. Choose another team member.',
    );
    this.name = 'AssigneeWithoutAccessError';
  }
}
