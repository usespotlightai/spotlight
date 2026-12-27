import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type { SlackPlatformPort } from '@integrations/application/ports/slack-platform.port';
import { SaysOnce } from '@integrations/application/services/says-once.service';
import { SpeakAsAgent } from '@integrations/application/services/speak-as-agent.service';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const PLACE = { channel: 'C1', thread: '1700.1' };

const APP = AgentSlackApp.claim({
  agentId: AgentId.of('agent_juno'),
  workspaceId: WorkspaceId.of('ws_1'),
  slackTeamId: 'T1',
  name: 'Juno',
  at: new Date('2026-12-27T09:00:00.000Z'),
})
  .created(
    SlackAppCredentials.of({
      appId: SlackAppId.of('A1'),
      clientId: OAuth2ClientId.of('client'),
      clientSecret: ClientSecret.of('secret'),
      signingSecret: ClientSecret.of('signing'),
    }),
  )
  .installed(SlackBot.of({ userId: 'UJUNO', token: AccessToken.of('xoxb-1') }));

const said = (
  over: Partial<Parameters<SpeakAsAgent['say']>[0]> = {},
): Parameters<SpeakAsAgent['say']>[0] => ({
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  marks: {
    'slack.agent-thread': 'C1:1700.1',
    'slack.agent-app': 'agent_juno',
    'slack.agent-person': 'U1',
  },
  agent: { id: 'agent_juno', name: 'Juno' },
  body: 'Time zones.',
  chatId: 'chat_1',
  ...over,
});

const speaking = (app: AgentSlackApp | null = APP) => {
  const post = vi.fn<SlackPlatformPort['post']>(async () => {});
  const whisper = vi.fn<SlackPlatformPort['whisper']>(async () => {});
  const setStatus = vi.fn<SlackPlatformPort['setStatus']>(async () => {});
  const warn = vi.fn();
  const speaker = new SpeakAsAgent(
    partial<AgentSlackAppRepository>({ of: async () => app }),
    partial<SlackPlatformPort>({ post, whisper, setStatus }),
    partial<InboxLinksPort>({
      chat: async () => 'https://spotlight.example/chat_1',
    }),
    new SaysOnce(
      new InMemoryEffects(),
      new EveryScope('delivery_1'),
      partial<LoggerPort>({ warn }),
    ),
    partial<LoggerPort>({ warn }),
  );

  return { speaker, post, whisper, setStatus, warn };
};

describe('SpeakAsAgent', () => {
  it('writes an answer in the thread, without a name or a link', async () => {
    const { speaker, post } = speaking();

    await speaker.say(said(), 'chat.replied');
    expect(post).toHaveBeenCalledExactlyOnceWith(APP.bot, PLACE, 'Time zones.');
  });

  it('names an agent that speaks through the app of another', async () => {
    const { speaker, post } = speaking();

    await speaker.say(
      said({ agent: { id: 'agent_rowan', name: 'Rowan' } }),
      'chat.replied',
    );
    expect(post.mock.calls[0]?.[2]).toBe('**Rowan**\n\nTime zones.');
  });

  it('cuts what is too long for Slack, and links to the rest', async () => {
    const { speaker, post } = speaking();

    await speaker.say(said({ body: 'a'.repeat(20_000) }), 'chat.replied');

    const text = post.mock.calls[0]?.[2] ?? '';

    expect(text.length).toBeLessThan(12_000);
    expect(text).toContain(
      '…\n\n[Open in Spotlight](https://spotlight.example/chat_1)',
    );
  });

  it('tells a refusal only to who asked', async () => {
    const { speaker, post, whisper } = speaking();

    await speaker.say(said(), 'chat.refused');
    expect(whisper).toHaveBeenCalledExactlyOnceWith(
      APP.bot,
      PLACE,
      'U1',
      'Time zones.',
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('shows that it works on it once a run starts', async () => {
    const { speaker, post, setStatus } = speaking();

    await speaker.say(said({ body: '' }), 'chat.run-assigned');
    expect(setStatus).toHaveBeenCalledExactlyOnceWith(
      APP.bot,
      PLACE,
      'is working on it…',
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('says nothing without a text, without an app, or for another workspace', async () => {
    const none = speaking(null);
    const own = speaking();

    await none.speaker.say(said(), 'chat.replied');
    await own.speaker.say(said({ body: ' ' }), 'chat.replied');
    await own.speaker.say(
      said({ workspaceId: WorkspaceId.of('ws_2') }),
      'chat.replied',
    );
    expect(none.post).not.toHaveBeenCalled();
    expect(own.post).not.toHaveBeenCalled();
  });

  it('writes an answer once, however often it is told', async () => {
    const { speaker, post } = speaking();

    await speaker.say(said(), 'chat.replied');
    await speaker.say(said(), 'chat.replied');
    expect(post).toHaveBeenCalledOnce();
  });

  it('comes back with an answer that Slack had no room for', async () => {
    const { speaker, post } = speaking();
    const limit = new UpstreamLimitError('posting', new Date(), 429);

    post.mockRejectedValueOnce(limit);
    await expect(speaker.say(said(), 'chat.replied')).rejects.toBe(limit);
    await speaker.say(said(), 'chat.replied');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('does not hold up anything when Slack shows no status', async () => {
    const { speaker, setStatus, warn } = speaking();

    setStatus.mockRejectedValueOnce(
      new UpstreamLimitError('showing', new Date(), 429),
    );
    await speaker.say(said({ body: '' }), 'chat.run-assigned');
    expect(warn).toHaveBeenCalledOnce();
  });

  it('logs a refusal of Slack, and goes on', async () => {
    const { speaker, post, warn } = speaking();

    post.mockRejectedValueOnce(new Error('channel_not_found'));
    await speaker.say(said(), 'chat.replied');
    expect(warn).toHaveBeenCalledOnce();
  });
});
