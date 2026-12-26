import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

// The scheme, host and port of a web address, or null for anything else.
const originOf = (url: string): string | null => {
  try {
    const { protocol, origin } = new URL(url);

    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

// The host of an address. Plain http stays visible, as it is another server than the same host over https.
const readableHostOf = (url: string): string => {
  const { protocol, host, origin } = new URL(url);

  return protocol === 'https:' ? host : origin;
};

// Where the token of a connection may go: the servers that get the access token, and the one address that gets the refresh token.
export class TokenDestinations {
  private constructor(
    readonly origins: readonly string[],
    // Null where it is not known, as before the first refresh at a server that is discovered.
    readonly tokenUrl: string | null,
  ) {}

  static of(input: {
    origins: readonly string[];
    tokenUrl: string | null;
  }): TokenDestinations {
    const origins = input.origins.map((each) => {
      const origin = originOf(each);

      if (origin === null) {
        throw new InvalidIntegrationPartError(
          'token destination',
          `is a web address, not ${JSON.stringify(each)}`,
        );
      }

      return origin;
    });

    return new TokenDestinations([...new Set(origins)], input.tokenUrl);
  }

  static rehydrate(stored: {
    origins: readonly string[];
    tokenUrl: string | null;
  }): TokenDestinations {
    try {
      return TokenDestinations.of(stored);
    } catch {
      throw new InconsistentStateError(
        'token destinations',
        'were stored in a shape they cannot take',
      );
    }
  }

  static nowhere(): TokenDestinations {
    return new TokenDestinations([], null);
  }

  allow(url: string): boolean {
    const origin = originOf(url);

    return origin !== null && this.origins.includes(origin);
  }

  // An address that is not known yet is allowed only as long as a server that is agreed names it itself. One that is written out needs an agreement.
  allowRefreshAt(tokenUrl: string, discoveredAt: string | null): boolean {
    return this.tokenUrl === null
      ? discoveredAt !== null && this.allow(discoveredAt)
      : this.tokenUrl === tokenUrl;
  }

  // The agreed address, where a server that is agreed names another one itself. The answer can be wrong, and the agreed address may still refresh the token.
  agreedInsteadOf(tokenUrl: string, discoveredAt: string): string | null {
    return this.tokenUrl !== tokenUrl && this.allow(discoveredAt)
      ? this.tokenUrl
      : null;
  }

  refreshingAt(tokenUrl: string): TokenDestinations {
    return new TokenDestinations(this.origins, tokenUrl);
  }

  // The host of this address where nobody agreed to it, or null where the token may go there.
  hostRefusedAt(url: string): string | null {
    return this.allow(url) ? null : readableHostOf(url);
  }

  // For an address that is written out. On a server that is agreed only the full address says what is new.
  hostRefusedForRefresh(tokenUrl: string): string | null {
    if (this.allowRefreshAt(tokenUrl, null)) {
      return null;
    }

    return this.allow(tokenUrl) ? tokenUrl : readableHostOf(tokenUrl);
  }

  // The servers of these that the other ones do not have, as a person reads them.
  beyond(agreed: TokenDestinations): readonly string[] {
    const servers = this.origins.filter((each) => !agreed.allow(each));
    const { tokenUrl } = this;
    const refreshes =
      tokenUrl === null ? null : agreed.hostRefusedForRefresh(tokenUrl);

    return [
      ...new Set([
        ...servers.map(readableHostOf),
        ...(refreshes === null ? [] : [refreshes]),
      ]),
    ];
  }

  equals(other: TokenDestinations): boolean {
    return (
      this.tokenUrl === other.tokenUrl &&
      this.origins.length === other.origins.length &&
      this.origins.every((each) => other.origins.includes(each))
    );
  }
}
