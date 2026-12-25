import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import {
  SECRET,
  type Secret,
} from '@shared-kernel/domain/value-objects/secret';

export interface RenewedAccess {
  readonly access: AccessToken;
  readonly agreed: TokenDestinations;
}

// A redirect to a redirect can encode the same text again.
const MAX_ENCODINGS = 2;

const decodedIn = (text: string): string =>
  text.replaceAll('+', ' ').replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });

export type TokenRefusal = 'not-named' | 'not-agreed';

// An access token together with where it may go. A server gets it only when the integration names the server now and the owner of the connection agreed to it.
export class ConnectionToken implements Secret {
  get [SECRET](): true {
    return true;
  }

  private constructor(
    readonly access: AccessToken,
    readonly integrationName: string,
    readonly ofPerson: boolean,
    private readonly named: TokenDestinations,
    private readonly agreed: TokenDestinations,
  ) {}

  static of(input: {
    access: AccessToken;
    integrationName: string;
    ofPerson: boolean;
    named: TokenDestinations;
    agreed: TokenDestinations;
  }): ConnectionToken {
    return new ConnectionToken(
      input.access,
      input.integrationName,
      input.ofPerson,
      input.named,
      input.agreed,
    );
  }

  get value(): string {
    return this.access.value;
  }

  mayGoTo(url: string): boolean {
    return this.refusalAt(url) === null;
  }

  refusalAt(url: string): TokenRefusal | null {
    if (!this.named.allow(url)) {
      return 'not-named';
    }

    return this.agreed.allow(url) ? null : 'not-agreed';
  }

  // Whether an address holds the token, as it is or encoded. An agreed server can send one back in a redirect.
  isIn(url: string): boolean {
    let text = url;

    for (let decoded = 0; decoded <= MAX_ENCODINGS; decoded += 1) {
      if (text.includes(this.value)) {
        return true;
      }

      text = decodedIn(text);
    }

    return false;
  }

  // The owner may have connected again in the meantime, so the new token brings its own agreement.
  renewed({ access, agreed }: RenewedAccess): ConnectionToken {
    return new ConnectionToken(
      access,
      this.integrationName,
      this.ofPerson,
      this.named,
      agreed,
    );
  }

  equals(other: ConnectionToken): boolean {
    return (
      this.access.equals(other.access) &&
      this.named.equals(other.named) &&
      this.agreed.equals(other.agreed)
    );
  }
}
