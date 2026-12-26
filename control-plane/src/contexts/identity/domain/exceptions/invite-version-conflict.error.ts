import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InviteVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(inviteId: string) {
    super(`Invite ${inviteId} has changed. Reload and try again.`);
    this.name = 'InviteVersionConflictError';
  }
}
