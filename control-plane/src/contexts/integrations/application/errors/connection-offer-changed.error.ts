import { ApplicationError } from '@shared-kernel/application/errors/application-error';

// What the person agreed to on the page is not what the integration uses now.
export class ConnectionOfferChangedError extends ApplicationError {
  readonly kind = 'conflict' as const;

  constructor(integrationName: string) {
    super(
      `${integrationName} was changed while you were looking at it. Look again at where the access goes.`,
    );
    this.name = 'ConnectionOfferChangedError';
  }
}
