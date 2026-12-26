import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InviteStoppedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'This invitation no longer works. Ask an admin of the workspace to send a new one.',
    );
    this.name = 'InviteStoppedError';
  }
}
