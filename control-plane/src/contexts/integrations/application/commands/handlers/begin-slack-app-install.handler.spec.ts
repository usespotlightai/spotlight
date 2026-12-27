import type {
  WorkspaceAccessPort,
  WorkspaceMembership,
} from '@identity/application/ports/workspace-access.port';
import { BeginSlackAppInstallCommand } from '@integrations/application/commands/begin-slack-app-install.command';
import { BeginSlackAppInstallHandler } from '@integrations/application/commands/handlers/begin-slack-app-install.handler';
import type { SlackSignInPort } from '@integrations/application/ports/slack-sign-in.port';
import type { AgentSlackApps } from '@integrations/application/services/agent-slack-apps.service';
import { SlackAdministration } from '@integrations/application/services/slack-administration.service';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADA = UserId.of('user_ada');
const INSTALL_URL = 'https://slack.com/oauth/v2/authorize?client_id=1';

const WAITING = AgentSlackApp.claim({
  agentId: AgentId.of('agent_juno'),
  workspaceId: WORKSPACE,
  slackTeamId: 'T1',
  name: 'Juno',
  at: NOW,
})
  .created(
    SlackAppCredentials.of({
      appId: SlackAppId.of('A1'),
      clientId: OAuth2ClientId.of('client'),
      clientSecret: ClientSecret.of('secret'),
      signingSecret: ClientSecret.of('signing'),
    }),
  )
  .waiting(null);

const READY = WAITING.installed(
  SlackBot.of({ userId: 'U1', token: AccessToken.of('xoxb-1') }),
);

const START = { url: INSTALL_URL, nonce: 'n', expiresAt: NOW };

const beginning = ({
  app = WAITING,
  tried = READY,
  workspaceId = WORKSPACE,
  isAdmin = true,
}: {
  readonly app?: AgentSlackApp | null;
  readonly tried?: AgentSlackApp;
  readonly workspaceId?: WorkspaceId;
  readonly isAdmin?: boolean;
} = {}) => {
  const installed = vi.fn(async () => tried);
  const toInstall = vi.fn(() => START);
  const ended = new BeginSlackAppInstallHandler(
    new SlackAdministration(
      partial<WorkspaceAccessPort>({
        inWorkspace: async () =>
          partial<WorkspaceMembership>({ isAdmin, workspaceId, viewer: ADA }),
      }),
    ),
    partial<AgentSlackAppRepository>({ of: async () => app }),
    partial<AgentSlackApps>({ installed }),
    partial<SlackSignInPort>({ toInstall }),
  ).execute(new BeginSlackAppInstallCommand('acme', 'agent_juno', ADA.value));

  return { ended, installed, toInstall };
};

describe('BeginSlackAppInstallHandler', () => {
  it('installs an app that somebody removed in Slack, now that a person asks', async () => {
    const { ended, installed } = beginning({ app: READY.removedAtSlack(NOW) });

    expect(await ended).toEqual({ kind: 'installed' });
    expect(installed).toHaveBeenCalledOnce();
  });

  it('asks Slack for nothing when the app is installed', async () => {
    const { ended, installed } = beginning({ app: READY });

    expect(await ended).toEqual({ kind: 'installed' });
    expect(installed).not.toHaveBeenCalled();
  });

  it('sends the person to Slack where Slack says so, and else says to wait', async () => {
    const sent = beginning({ tried: WAITING.waiting(INSTALL_URL) });

    expect(await sent.ended).toEqual({ kind: 'needs-person', start: START });
    expect(sent.toInstall).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE, by: ADA }),
      INSTALL_URL,
    );
    expect(await beginning({ tried: WAITING }).ended).toEqual({
      kind: 'needs-person',
      start: null,
    });
  });

  it('knows no app of another workspace, and refuses one who is no admin', async () => {
    const other = beginning({ workspaceId: WorkspaceId.of('ws_2') });

    expect(await other.ended).toBeNull();
    expect(await beginning({ app: null }).ended).toBeNull();
    expect(other.installed).not.toHaveBeenCalled();
    await expect(beginning({ isAdmin: false }).ended).rejects.toThrow(
      'Only a workspace admin',
    );
  });
});
