import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';

/** The bot user that an app has in the Slack workspace where it is installed. */
export class SlackBot {
  private constructor(
    readonly userId: string,
    readonly token: AccessToken,
  ) {}

  static of(input: {
    readonly userId: string;
    readonly token: AccessToken;
  }): SlackBot {
    return new SlackBot(input.userId, input.token);
  }

  equals(other: SlackBot): boolean {
    return this.userId === other.userId && this.token.equals(other.token);
  }
}
