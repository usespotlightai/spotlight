import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class OAuth2ClientRegistrationVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(
      `Another request just registered the OAuth client for ${integration}. Try again.`,
    );
    this.name = 'OAuth2ClientRegistrationVersionConflictError';
  }
}
