import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import type { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import type { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import type { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';

export const SLACK_PLATFORM = Symbol('SLACK_PLATFORM');

export type SlackInstall =
  | { readonly kind: 'installed'; readonly bot: SlackBot }
  // A person, or an admin of the Slack workspace, has to say yes there.
  | { readonly kind: 'needs-person'; readonly installUrl: string | null };

export interface SlackPerson {
  readonly name: string;
  // Null for somebody of another Slack workspace, whose address Slack does not vouch for here.
  readonly email: string | null;
}

export interface SlackMessage {
  readonly at: string;
  readonly author: string | null;
  readonly text: string;
}

interface SlackPlace {
  readonly channel: string;
  readonly thread: string;
}

/** What Spotlight asks of Slack for the apps of agents. */
export interface SlackPlatformPort {
  createApp(token: AccessToken, name: string): Promise<SlackAppCredentials>;

  renameApp(token: AccessToken, appId: SlackAppId, name: string): Promise<void>;

  setPicture(
    token: AccessToken,
    appId: SlackAppId,
    picture: SlackAppPicture,
  ): Promise<void>;

  // An app that is gone already counts as deleted.
  deleteApp(token: AccessToken, appId: SlackAppId): Promise<void>;

  install(token: AccessToken, appId: SlackAppId): Promise<SlackInstall>;

  // Whether Slack still takes the token of the bot.
  isInstalled(bot: SlackBot): Promise<boolean>;

  person(
    bot: SlackBot,
    slackTeamId: string,
    userId: string,
  ): Promise<SlackPerson | null>;

  // The latest messages, oldest first.
  thread(bot: SlackBot, place: SlackPlace): Promise<readonly SlackMessage[]>;

  file(bot: SlackBot, url: string): Promise<Uint8Array>;

  post(bot: SlackBot, place: SlackPlace, markdown: string): Promise<void>;

  // Only this person sees it.
  whisper(
    bot: SlackBot,
    place: SlackPlace,
    userId: string,
    markdown: string,
  ): Promise<void>;

  // An empty status takes it away.
  setStatus(bot: SlackBot, place: SlackPlace, status: string): Promise<void>;
}
