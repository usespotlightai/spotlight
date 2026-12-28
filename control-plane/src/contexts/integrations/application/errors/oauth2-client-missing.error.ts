import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class OAuth2ClientMissingError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(readonly integration: string) {
    super(`Integration ${integration} has no OAuth2 client.`);
    this.name = 'OAuth2ClientMissingError';
  }
}
