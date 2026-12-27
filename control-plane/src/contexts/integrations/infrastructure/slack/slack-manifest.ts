export interface SlackAddresses {
  // Where Slack sends what the apps of agents hear.
  readonly events: string;
  readonly callback: string;
  // Where a person manages the agents.
  readonly app: string;
}

const HEARS = [
  'app_mention',
  'app_uninstalled',
  'message.channels',
  'message.groups',
  'tokens_revoked',
] as const;

const SCOPES = [
  'app_mentions:read',
  'channels:history',
  'chat:write',
  'files:read',
  'groups:history',
  'users:read',
  'users:read.email',
] as const;

/** What the Slack app of an agent is. It is sent whole each time, as Slack replaces the one it has. */
export const slackManifest = (
  name: string,
  addresses: SlackAddresses,
): Readonly<Record<string, unknown>> => ({
  display_information: {
    name,
    description: 'An agent of your team in Spotlight',
  },
  features: { bot_user: { display_name: name, always_online: true } },
  oauth_config: {
    redirect_urls: [addresses.callback],
    scopes: { bot: [...SCOPES] },
  },
  settings: {
    event_subscriptions: {
      request_url: addresses.events,
      bot_events: [...HEARS],
    },
    org_deploy_enabled: false,
    socket_mode_enabled: false,
    token_rotation_enabled: false,
    managed_app_settings: {
      is_install_from_slack_disabled: true,
      external_app_management_url: addresses.app,
    },
  },
});
