import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotYoursToInviteError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super('Invite this person as an admin first, then make them an owner.');
    this.name = 'NotYoursToInviteError';
  }
}
