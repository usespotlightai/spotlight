import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PersonSuspendedError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'This person is suspended in this workspace. Unsuspend them first, then add them to the team.',
    );
    this.name = 'PersonSuspendedError';
  }
}
