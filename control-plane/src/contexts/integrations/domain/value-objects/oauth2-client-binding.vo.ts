import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';

export interface OAuth2Provider {
  // Null where the definition writes the addresses out, so no server names itself.
  readonly issuer: string | null;
  readonly authorize: string;
  readonly token: string;
}

export type OAuth2ClientMismatch = 'other-addresses' | 'other-issuer';

// The provider that issued a client. The client and its secret go to no other one, whatever a definition names.
export class OAuth2ClientBinding {
  private constructor(
    private readonly issuer: OAuth2Endpoint | null,
    private readonly authorize: OAuth2Endpoint,
    private readonly token: OAuth2Endpoint,
  ) {}

  static of(provider: OAuth2Provider): OAuth2ClientBinding {
    return new OAuth2ClientBinding(
      provider.issuer === null ? null : OAuth2Endpoint.of(provider.issuer),
      OAuth2Endpoint.of(provider.authorize),
      OAuth2Endpoint.of(provider.token),
    );
  }

  mismatchWith(provider: OAuth2Provider): OAuth2ClientMismatch | null {
    if (
      this.authorize.value !== provider.authorize ||
      !this.givesTokensAt(provider.token)
    ) {
      return 'other-addresses';
    }

    return provider.issuer === null || provider.issuer === this.issuer?.value
      ? null
      : 'other-issuer';
  }

  givesTokensAt(tokenUrl: string): boolean {
    return this.token.value === tokenUrl;
  }
}
