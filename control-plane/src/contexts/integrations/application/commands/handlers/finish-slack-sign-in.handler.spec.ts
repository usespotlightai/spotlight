import type {
  WorkspaceAccessPort,
  WorkspaceMembership,
} from '@identity/application/ports/workspace-access.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { FinishSlackSignInCommand } from '@integrations/application/commands/finish-slack-sign-in.command';
import { FinishSlackSignInHandler } from '@integrations/application/commands/handlers/finish-slack-sign-in.handler';
import type {
  SlackIntent,
  SlackSignInPort,
} from '@integrations/application/ports/slack-sign-in.port';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADA = UserId.of('user_ada');
const JUNO = AgentId.of('agent_juno');

const TO_CONNECT: SlackIntent = {
  workspaceId: WORKSPACE,
  by: ADA,
  agentId: null,
};
const TO_INSTALL: SlackIntent = { ...TO_CONNECT, agentId: JUNO };

const connection = (slackTeamId = 'T1') =>
  SlackConnection.connect(WORKSPACE, {
    slackTeamId,
    slackTeamName: 'Acme',
    token: AccessToken.of('xoxp-old'),
    by: ADA,
    at: NOW,
  });

const APP = AgentSlackApp.claim({
  agentId: JUNO,
  workspaceId: WORKSPACE,
  slackTeamId: 'T1',
  name: 'Juno',
  at: NOW,
}).created(
  SlackAppCredentials.of({
    appId: SlackAppId.of('A1'),
    clientId: OAuth2ClientId.of('client'),
    clientSecret: ClientSecret.of('secret'),
    signingSecret: ClientSecret.of('signing'),
  }),
);

const BOT = SlackBot.of({ userId: 'UJUNO', token: AccessToken.of('xoxb-1') });

const finishing = async ({
  intent = TO_CONNECT,
  admin = true,
  existing = null,
  signIn = {},
}: {
  readonly intent?: SlackIntent | null;
  readonly admin?: boolean;
  readonly existing?: SlackConnection | null;
  readonly signIn?: Partial<SlackSignInPort>;
} = {}) => {
  const saveConnection = vi.fn(async (_: SlackConnection) => {});
  const saveApp = vi.fn(async (_: AgentSlackApp) => {});
  const connected = vi.fn<SlackSignInPort['connected']>(async () => ({
    token: AccessToken.of('xoxp-new'),
    slackTeamId: 'T1',
    slackTeamName: 'Acme',
  }));
  const end = await new FinishSlackSignInHandler(
    partial<SlackSignInPort>({
      returned: async () => intent,
      connected,
      installed: async () => ({ appId: 'A1', slackTeamId: 'T1', bot: BOT }),
      ...signIn,
    }),
    partial<WorkspaceAccessPort>({
      inWorkspace: async () => partial<WorkspaceMembership>({ isAdmin: admin }),
    }),
    partial<WorkspaceReaderPort>({ slugOf: async () => 'acme' }),
    partial<SlackConnectionRepository>({
      of: async () => existing,
      save: saveConnection,
    }),
    partial<AgentSlackAppRepository>({ of: async () => APP, save: saveApp }),
    partial<TransactionPort>({ inTransaction: (work) => work() }),
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ info: vi.fn() }),
  ).execute(new FinishSlackSignInCommand('state', 'code', 'nonce', ADA.value));

  return { end, saveConnection, saveApp, connected };
};

const refused = (reason: string, slug: string | null = 'acme') => ({
  kind: 'refused',
  slug,
  reason,
});

describe('FinishSlackSignInHandler', () => {
  it('connects the workspace, and takes a new token when it is connected', async () => {
    for (const existing of [null, connection()]) {
      const { end, saveConnection } = await finishing({ existing });

      expect(end).toEqual({ kind: 'connected', slug: 'acme' });
      expect(saveConnection.mock.calls[0]?.[0].token.value).toBe('xoxp-new');
    }
  });

  it('refuses a sign-in that expired, before it asks Slack', async () => {
    const { end, connected } = await finishing({ intent: null });

    expect(end).toEqual(refused('expired', null));
    expect(connected).not.toHaveBeenCalled();
  });

  it('refuses one who is no admin any more, before it asks Slack', async () => {
    const { end, connected } = await finishing({ admin: false });

    expect(end).toEqual(refused('not-allowed'));
    expect(connected).not.toHaveBeenCalled();
  });

  it('says why Slack did not connect', async () => {
    const byReason = {
      'slack-refused': { signIn: { connected: async () => null } },
      'other-workspace': { existing: connection('T2') },
      disconnecting: { existing: connection().disconnected(NOW) },
    };

    for (const [reason, given] of Object.entries(byReason)) {
      const { end, saveConnection } = await finishing(given);

      expect(end).toEqual(refused(reason));
      expect(saveConnection).not.toHaveBeenCalled();
    }
  });

  it('installs the app of an agent', async () => {
    const { end, saveApp } = await finishing({ intent: TO_INSTALL });

    expect(end).toEqual({ kind: 'connected', slug: 'acme' });
    expect(saveApp.mock.calls[0]?.[0].status).toBe('ready');
  });

  it('takes only the bot of that app, in that Slack workspace', async () => {
    const byReason = {
      'slack-refused': { appId: 'A2', slackTeamId: 'T1', bot: BOT },
      'other-workspace': { appId: 'A1', slackTeamId: 'T2', bot: BOT },
    };

    for (const [reason, grant] of Object.entries(byReason)) {
      const { end, saveApp } = await finishing({
        intent: TO_INSTALL,
        signIn: { installed: async () => grant },
      });

      expect(end).toEqual(refused(reason));
      expect(saveApp).not.toHaveBeenCalled();
    }
  });
});
