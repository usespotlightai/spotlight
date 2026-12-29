import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InviteeCountError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(most: number, count: number) {
    super(`Enter between 1 and ${most} email addresses. You entered ${count}.`);
    this.name = 'InviteeCountError';
  }
}
