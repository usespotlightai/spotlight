import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotInTheWorkspaceError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super('Invite this person to the workspace first.');
    this.name = 'NotInTheWorkspaceError';
  }
}
