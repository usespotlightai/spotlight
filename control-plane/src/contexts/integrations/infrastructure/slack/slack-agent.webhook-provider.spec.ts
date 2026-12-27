import { createHmac } from 'node:crypto';

import type { SlackPlatformPort } from '@integrations/application/ports/slack-platform.port';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { SlackAgentWebhookProvider } from '@integrations/infrastructure/slack/slack-agent.webhook-provider';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const SECONDS = NOW.getTime() / 1000;

const appOf = (name: string): AgentSlackApp =>
  AgentSlackApp.claim({
    agentId: AgentId.of(`agent_${name}`),
    workspaceId: WorkspaceId.of('ws_1'),
    slackTeamId: 'T1',
    name,
    at: NOW,
  })
    .created(
      SlackAppCredentials.of({
        appId: SlackAppId.of(`A${name.toUpperCase()}`),
        clientId: OAuth2ClientId.of('client'),
        clientSecret: ClientSecret.of('secret'),
        signingSecret: ClientSecret.of(`signing-${name}`),
      }),
    )
    .installed(
      SlackBot.of({
        userId: `U${name.toUpperCase()}`,
        token: AccessToken.of(`xoxb-${name}`),
      }),
    );

const hearing = (
  slack: Partial<SlackPlatformPort> = {},
  chatsAt: readonly string[] = ['C1:1700.1'],
) => {
  const stored = [appOf('Juno'), appOf('Rowan')];
  const save = vi.fn(async (_: AgentSlackApp) => {});
  const provider = new SlackAgentWebhookProvider(
    partial<AgentSlackAppRepository>({
      withAppId: async (id) =>
        stored.find((each) => each.credentials?.appId.equals(id)) ?? null,
      ofWorkspace: async () => stored,
      save,
    }),
    partial<SlackPlatformPort>({
      person: async (_bot, _team, id) => ({
        name: id === 'U1' ? 'Ada' : 'Bea',
        email: `${id}@example.com`,
      }),
      thread: async () => [
        { at: '1700.1', author: 'U2', text: 'Retries fail' },
        { at: '1700.2', author: 'U1', text: '<@UJUNO> why?' },
      ],
      ...slack,
    }),
    { hasChatAt: async (_, mark) => chatsAt.includes(mark.value) },
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ warn: vi.fn() }),
  );

  return { provider, save };
};

const said = (event: object, app = 'AJUNO') => ({
  type: 'event_callback',
  api_app_id: app,
  team_id: 'T1',
  event_id: 'Ev1',
  event: { user: 'U1', channel: 'C1', ts: '1700.2', ...event },
});

const delivered = (
  body: unknown,
  {
    secret = 'signing-Juno',
    at = SECONDS,
  }: { secret?: string; at?: number } = {},
) => {
  const raw = Buffer.from(JSON.stringify(body));

  return {
    body,
    raw,
    headers: {
      'x-slack-request-timestamp': String(at),
      'x-slack-signature': `v0=${createHmac('sha256', secret)
        .update(`v0:${at}:`)
        .update(raw)
        .digest('hex')}`,
    },
  };
};

const TAG = said({ type: 'app_mention', text: '<@UJUNO> why?' });

describe('SlackAgentWebhookProvider', () => {
  it('takes only what the app that the delivery names signed, and only while fresh', async () => {
    const { provider } = hearing();
    const verifies = (...input: Parameters<typeof delivered>) =>
      provider.verifies(unverified(delivered(...input)));

    expect(await verifies(TAG)).toBe(true);
    expect(await verifies(TAG, { secret: 'signing-Rowan' })).toBe(false);
    expect(await verifies(TAG, { at: SECONDS - 301 })).toBe(false);
    expect(await verifies(TAG, { at: SECONDS + 301 })).toBe(false);
    expect(await verifies(TAG, { at: Number.NaN })).toBe(false);
    expect(await verifies(said({ type: 'message' }, 'AGONE'))).toBe(false);
    expect(
      await provider.verifies(unverified({ ...delivered(TAG), headers: {} })),
    ).toBe(false);
  });

  it('answers the check of Slack, and only a plain challenge', async () => {
    const { provider } = hearing();
    const check = (challenge: string) => ({
      body: { type: 'url_verification', challenge },
      raw: Buffer.from('{}'),
      headers: {},
    });

    expect(await provider.verifies(unverified(check('abc')))).toBe(true);
    expect(provider.answer(check('abc'))).toBe('abc');
    expect(await provider.verifies(unverified(check('<script>')))).toBe(false);
    expect(provider.answer(check('<script>'))).toBeNull();
  });

  it('asks the agent whose app is tagged, with what the thread says before', async () => {
    const { provider } = hearing();
    const { happenings } = await provider.read(
      delivered(
        said({
          type: 'app_mention',
          text: '<@UJUNO> why?',
          thread_ts: '1700.1',
        }),
      ),
    );

    expect(happenings).toHaveLength(1);
    expect(happenings[0]).toMatchObject({
      happening: 'slack.agent.asked',
      message: { body: '@Juno why?' },
      authorEmail: 'U1@example.com',
      chat: {
        agentId: 'agent_Juno',
        surroundings: 'Bea: Retries fail',
        marks: [
          { kind: 'slack.agent-thread', value: 'C1:1700.1', finds: true },
          { kind: 'slack.agent-app', value: 'agent_Juno', finds: false },
          { kind: 'slack.agent-person', value: 'U1', finds: false },
        ],
      },
    });
  });

  it('starts a thread at the message when there is none, and asks without a thread it cannot read', async () => {
    const fresh = await hearing().provider.read(delivered(TAG));

    expect(fresh.happenings[0]?.chat).toMatchObject({
      surroundings: null,
      marks: [{ value: 'C1:1700.2' }, {}, {}],
    });

    const unreadable = await hearing({
      thread: async () => {
        throw new Error('not_in_channel');
      },
    }).provider.read(
      delivered(said({ type: 'app_mention', thread_ts: '1700.1' })),
    );

    expect(unreadable.happenings[0]?.chat?.surroundings).toBeNull();
  });

  it('hears a reply in a thread, and says which app heard it', async () => {
    const { provider } = hearing();
    const { happenings } = await provider.read(
      delivered(
        said({ type: 'message', text: 'And now?', thread_ts: '1700.1' }),
      ),
    );

    expect(happenings[0]).toMatchObject({
      happening: 'slack.agent.replied',
      continuesChat: true,
      heardBy: {
        agentId: 'agent_Juno',
        speaker: { kind: 'slack.agent-person', value: 'U1' },
      },
    });
  });

  it.each([
    ['a message outside a thread', { text: 'Hello' }],
    [
      'a reply that tags an agent, which arrives as a tag too',
      { text: '<@UROWAN> you?', thread_ts: '1700.1' },
    ],
    ['what a bot writes', { text: 'Hi', thread_ts: '1700.1', bot_id: 'B1' }],
    [
      'what the agent itself writes',
      { text: 'Hi', thread_ts: '1700.1', user: 'UJUNO' },
    ],
    [
      'an edit',
      { text: 'Hi', thread_ts: '1700.1', subtype: 'message_changed' },
    ],
  ])('leaves out %s', async (_, event) => {
    const { provider } = hearing();

    expect(
      (await provider.read(delivered(said({ type: 'message', ...event }))))
        .happenings,
    ).toEqual([]);
  });

  it('hears a message with a file, and fetches the file as the app', async () => {
    const file = vi.fn(async () => new Uint8Array([1]));
    const { happenings } = await hearing({ file }).provider.read(
      delivered(
        said({
          type: 'message',
          subtype: 'file_share',
          thread_ts: '1700.1',
          files: [
            {
              name: 'log.txt',
              url_private_download: 'https://files.slack.com/1',
            },
            { name: 'gone.txt' },
          ],
        }),
      ),
    );
    const attachments = happenings[0]?.attachments ?? [];

    expect(attachments.map((each) => each.name)).toEqual(['log.txt']);
    await attachments[0]?.fetch();
    expect(file).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'UJUNO' }),
      'https://files.slack.com/1',
    );
  });

  it('waits for a person once the app is out of Slack', async () => {
    for (const type of ['app_uninstalled', 'tokens_revoked']) {
      const { provider, save } = hearing({ isInstalled: async () => false });

      await provider.received(delivered(said({ type })));
      expect(save.mock.calls[0]?.[0]).toMatchObject({
        status: 'waiting',
        removedAt: NOW,
      });
    }

    const { provider, save } = hearing();

    await provider.received(delivered(TAG));
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps an app that was installed again before Slack told of its removal', async () => {
    const { provider, save } = hearing({ isInstalled: async () => true });

    await provider.received(delivered(said({ type: 'app_uninstalled' })));
    expect(save).not.toHaveBeenCalled();
  });

  it('leaves the threads of people alone, without a call to Slack', async () => {
    const person = vi.fn(async () => null);
    const { provider } = hearing({ person }, []);
    const reply = said({ type: 'message', text: 'Hi', thread_ts: '1700.1' });

    expect((await provider.read(delivered(reply))).happenings).toEqual([]);
    expect(person).not.toHaveBeenCalled();
  });

  it('keeps nothing of a message that starts a thread without a tag', () => {
    const { provider } = hearing();
    const ignores = (event: object) => provider.ignores(delivered(said(event)));

    expect(ignores({ type: 'message', text: 'Lunch?' })).toBe(true);
    expect(ignores({ type: 'message', thread_ts: '1700.1' })).toBe(false);
    expect(ignores({ type: 'app_mention' })).toBe(false);
    expect(ignores({ type: 'app_uninstalled' })).toBe(false);
  });
});
