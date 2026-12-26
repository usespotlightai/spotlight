import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ConnectionsStillChangingError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(
      `Connections for ${integration} changed during the update. No changes were saved. Try again.`,
    );
    this.name = 'ConnectionsStillChangingError';
  }
}
