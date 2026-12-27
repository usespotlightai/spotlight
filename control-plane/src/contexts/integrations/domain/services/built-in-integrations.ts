import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';

/** An integration that a team can add in the app, with no definition of its own. */
export interface BuiltInIntegration {
  readonly key: IntegrationKey;
  readonly name: string;
  // Its service gives a client only to the deployment, so it connects only where the deployment has one.
  readonly requiresClient: boolean;
  readonly definition: Readonly<Record<string, unknown>>;
}

const LINEAR: BuiltInIntegration = {
  key: IntegrationKey.of('linear'),
  name: 'Linear',
  requiresClient: false,
  // The server lists its tools, and says of each whether it only reads.
  definition: {
    integration: 'linear',
    name: 'Linear',
    connection: {
      actsAs: 'team',
      oauth2: { discover: true, scopes: ['read', 'write'] },
    },
    mcp: { url: 'https://mcp.linear.app/mcp', auth: { oauth2: {} } },
  },
};

// An expression, as a definition writes it.
const e = (source: string): string => `\${{ ${source} }}`;

const SLACK_API = 'https://slack.com/api';

const calling = (method: string) => ({
  auth: { oauth2: {} },
  url: `${SLACK_API}/${method}`,
  expect: { success: e('response.ok') },
});

const reading = (method: string, query: Readonly<Record<string, string>>) => ({
  request: { ...calling(method), method: 'GET', query },
});

const channelInput = {
  type: 'string',
  required: true,
  description: 'The ID of the channel, as in C0123456789',
};

const threadInput = {
  type: 'string',
  required: true,
  description: 'The time stamp of the first message, as in 1700000000.123456',
};

const SLACK: BuiltInIntegration = {
  key: IntegrationKey.of('slack'),
  name: 'Slack',
  requiresClient: true,
  definition: {
    integration: 'slack',
    name: 'Slack',
    connection: {
      actsAs: 'team',
      oauth2: {
        authorize: 'https://slack.com/oauth/v2/authorize',
        token: 'https://slack.com/api/oauth.v2.access',
        scopeSeparator: ',',
        pkce: false,
        identity: e('response.team.name'),
        scopes: [
          'channels:history',
          'channels:read',
          'chat:write',
          'users:read',
        ],
      },
    },
    actions: {
      'list-channels': reading('conversations.list', {
        exclude_archived: 'true',
        limit: '200',
        cursor: e('inputs.cursor'),
      }),
      'read-channel': reading('conversations.history', {
        channel: e('inputs.channel'),
        limit: '50',
      }),
      'read-thread': reading('conversations.replies', {
        channel: e('inputs.channel'),
        ts: e('inputs.thread'),
        limit: '100',
      }),
      'find-person': reading('users.info', { user: e('inputs.user') }),
      'post-message': {
        request: {
          ...calling('chat.postMessage'),
          body: {
            channel: e('inputs.channel'),
            markdown_text: e('inputs.text'),
          },
        },
      },
      'reply-in-thread': {
        request: {
          ...calling('chat.postMessage'),
          body: {
            channel: e('inputs.channel'),
            thread_ts: e('inputs.thread'),
            markdown_text: e('inputs.text'),
          },
        },
      },
    },
    tools: {
      'list-channels': {
        action: 'list-channels',
        readOnly: true,
        description: 'Lists the public channels of the Slack workspace.',
        inputs: {
          cursor: {
            type: 'string',
            default: '',
            description: 'next_cursor of the page before',
          },
        },
      },
      'read-channel': {
        action: 'read-channel',
        readOnly: true,
        description: 'Reads the latest messages of a Slack channel.',
        inputs: { channel: channelInput },
      },
      'read-thread': {
        action: 'read-thread',
        readOnly: true,
        description: 'Reads the messages of a Slack thread.',
        inputs: { channel: channelInput, thread: threadInput },
      },
      'find-person': {
        action: 'find-person',
        readOnly: true,
        description: 'Reads the name and the time zone of a Slack user.',
        inputs: {
          user: {
            type: 'string',
            required: true,
            description: 'The ID of the user, as in U0123456789',
          },
        },
      },
      'post-message': {
        action: 'post-message',
        description: 'Posts a message to a Slack channel.',
        inputs: {
          channel: channelInput,
          text: { type: 'string', required: true, description: 'Markdown' },
        },
      },
      'reply-in-thread': {
        action: 'reply-in-thread',
        description: 'Replies in a Slack thread.',
        inputs: {
          channel: channelInput,
          thread: threadInput,
          text: { type: 'string', required: true, description: 'Markdown' },
        },
      },
    },
  },
};

export const BUILT_IN_INTEGRATIONS: readonly BuiltInIntegration[] = [
  LINEAR,
  SLACK,
];
