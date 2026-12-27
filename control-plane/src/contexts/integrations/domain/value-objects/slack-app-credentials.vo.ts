import type { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import type { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import {
  SECRET,
  type Secret,
} from '@shared-kernel/domain/value-objects/secret';

interface Parts {
  readonly appId: SlackAppId;
  readonly clientId: OAuth2ClientId;
  readonly clientSecret: ClientSecret;
  // What Slack signs each delivery of the app with.
  readonly signingSecret: ClientSecret;
}

/** What Slack gives for an app when it is created. */
export class SlackAppCredentials implements Secret {
  get [SECRET](): true {
    return true;
  }

  private constructor(private readonly parts: Parts) {}

  static of(parts: Parts): SlackAppCredentials {
    return new SlackAppCredentials(parts);
  }

  get appId(): SlackAppId {
    return this.parts.appId;
  }

  get clientId(): OAuth2ClientId {
    return this.parts.clientId;
  }

  get clientSecret(): ClientSecret {
    return this.parts.clientSecret;
  }

  get signingSecret(): ClientSecret {
    return this.parts.signingSecret;
  }

  equals(other: SlackAppCredentials): boolean {
    return (
      this.appId.equals(other.appId) &&
      this.clientId.equals(other.clientId) &&
      this.clientSecret.equals(other.clientSecret) &&
      this.signingSecret.equals(other.signingSecret)
    );
  }

  toJSON(): string {
    return '[slack app credentials]';
  }
}
