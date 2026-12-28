import type { OAuth2ClientMismatch } from '@integrations/domain/value-objects/oauth2-client-binding.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export type OAuth2ClientRefusal = OAuth2ClientMismatch | 'no-addresses';

const MESSAGES: Record<OAuth2ClientRefusal, (integration: string) => string> = {
  'no-addresses': (integration) =>
    `The OAuth2 client for integration ${integration} has no authorize and token address.`,
  'other-addresses': (integration) =>
    `The OAuth2 client for integration ${integration} is for another authorize or token address.`,
  'other-issuer': (integration) =>
    `Integration ${integration} has no OAuth2 client for its authorization server.`,
};

export class OAuth2ClientMismatchError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly integration: string,
    readonly refusal: OAuth2ClientRefusal,
  ) {
    super(MESSAGES[refusal](integration));
    this.name = 'OAuth2ClientMismatchError';
  }
}
