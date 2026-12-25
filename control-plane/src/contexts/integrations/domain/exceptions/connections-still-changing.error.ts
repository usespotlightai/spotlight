import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ConnectionsStillChangingError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(
      `The connections of ${integration} changed while Spotlight was about to change the integration, so it changed nothing. Please try again.`,
    );
    this.name = 'ConnectionsStillChangingError';
  }
}
