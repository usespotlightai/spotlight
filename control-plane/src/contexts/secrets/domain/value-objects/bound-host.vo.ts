import { InvalidSecretError } from '@secrets/domain/exceptions/invalid-secret.error';

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

const HOST = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

export class BoundHost {
  private readonly kind = 'bound-host';

  private constructor(readonly value: string) {}

  static of(raw: string): BoundHost {
    const host = raw.trim().toLowerCase();

    if (!HOST.test(host)) {
      throw new InvalidSecretError(
        'host',
        'must be one host with no scheme, port or path, as in api.linear.app',
      );
    }

    return new BoundHost(host);
  }

  // Egress sends a secret only to port 443, so Spotlight does too. A URL has no port where it is the usual one of its scheme, also when it is written out.
  serves(url: URL): boolean {
    return this.isAt(url) && url.port === '';
  }

  isMissedByPort(url: URL): boolean {
    return this.isAt(url) && url.port !== '';
  }

  private isAt(url: URL): boolean {
    return url.protocol === 'https:' && url.hostname === this.value;
  }

  equals(other: BoundHost): boolean {
    return other instanceof BoundHost && this.value === other.value;
  }
}
