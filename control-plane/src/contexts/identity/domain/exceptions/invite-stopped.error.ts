import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InviteStoppedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'This invitation is no longer valid. Ask a workspace admin for a new one.',
    );
    this.name = 'InviteStoppedError';
  }
}
