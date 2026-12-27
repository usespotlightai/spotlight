import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import type { SlackPlatformPort } from '@integrations/application/ports/slack-platform.port';
import { AgentSlackApps } from '@integrations/application/services/agent-slack-apps.service';
import { AgentSlackApp } from '@integrations/domain/aggregates/agent-slack-app.aggregate';
import { SlackConnection } from '@integrations/domain/aggregates/slack-connection.aggregate';
import { SlackAppBeingChangedError } from '@integrations/domain/exceptions/slack-app-being-changed.error';
import { SlackAppBeingCreatedError } from '@integrations/domain/exceptions/slack-app-being-created.error';
import type { AgentSlackAppRepository } from '@integrations/domain/repositories/agent-slack-app.repository';
import type { SlackConnectionRepository } from '@integrations/domain/repositories/slack-connection.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');

const agentNamed = (name: string): TeamAgent =>
  partial<TeamAgent>({
    id: AgentId.of(`agent_${name}`),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    name,
    avatar: { shape: 'star', color: 'amber' },
  });

const JUNO = agentNamed('Juno');
const ROWAN = agentNamed('Rowan');

const CREDENTIALS = SlackAppCredentials.of({
  appId: SlackAppId.of('A1'),
  clientId: OAuth2ClientId.of('client'),
  clientSecret: ClientSecret.of('secret'),
  signingSecret: ClientSecret.of('signing'),
});

const connection = () =>
  SlackConnection.connect(WORKSPACE, {
    slackTeamId: 'T1',
    slackTeamName: 'Acme',
    token: AccessToken.of('xoxp-1'),
    by: UserId.of('user_ada'),
    at: NOW,
  });

const keeping = ({
  connected = connection(),
  deleteApp = async () => {},
}: {
  readonly connected?: SlackConnection | null;
  readonly deleteApp?: SlackPlatformPort['deleteApp'];
} = {}) => {
  const stored = new Map<string, AgentSlackApp>();
  let present = connected;
  let now = NOW;
  let agents = [JUNO, ROWAN];
  const forgotten: string[] = [];
  const platform = {
    createApp: vi.fn(async (_: AccessToken, name: string) =>
      SlackAppCredentials.of({
        appId: SlackAppId.of(`A${name.toUpperCase()}`),
        clientId: OAuth2ClientId.of('client'),
        clientSecret: ClientSecret.of('secret'),
        signingSecret: ClientSecret.of('signing'),
      }),
    ),
    install: vi.fn<SlackPlatformPort['install']>(async () => ({
      kind: 'installed',
      bot: SlackBot.of({ userId: 'U1', token: AccessToken.of('xoxb-1') }),
    })),
    renameApp: vi.fn(async () => {}),
    setPicture: vi.fn<SlackPlatformPort['setPicture']>(async () => {}),
    deleteApp,
  };
  const apps = partial<AgentSlackAppRepository>({
    of: async (id) => stored.get(id.value) ?? null,
    ofWorkspace: async () => [...stored.values()],
    save: async (app) => {
      stored.set(app.agentId.value, app);
    },
    removeOfWorkspace: async () => {
      stored.clear();
    },
    remove: async (app) => {
      stored.delete(app.agentId.value);
    },
  });
  const service = new AgentSlackApps(
    partial<SlackConnectionRepository>({
      of: async () => present,
      removeOf: async (id) => {
        forgotten.push(id.value);
      },
    }),
    apps,
    partial<AgentsPort>({
      find: async (id) => agents.find((each) => each.id.equals(id)) ?? null,
      ofTeam: async () => agents,
    }),
    partial<TeamDirectoryPort>({
      inWorkspace: async () => [partial<TeamProfile>({ id: TEAM })],
    }),
    partial<SlackPlatformPort>(platform),
    partial<ClockPort>({ now: () => now }),
    partial<LoggerPort>({ warn: vi.fn() }),
  );

  return {
    service,
    stored,
    platform,
    forgotten,
    wait: (seconds: number) => {
      now = new Date(now.getTime() + seconds * 1000);
    },
    disconnect: () => {
      present = null;
    },
    deleteAgents: () => {
      agents = [];
    },
    rename: (to: string) => {
      agents = [{ ...JUNO, name: to }];
    },
    restyle: (shape: string, color: string) => {
      agents = [{ ...JUNO, avatar: { shape, color } }];
    },
  };
};

const JUNOS = JUNO.id.value;
const ROWANS = ROWAN.id.value;

describe('AgentSlackApps', () => {
  it('gives each agent one app, however often it is told', async () => {
    const { service, stored, platform } = keeping();

    await service.followAll(WORKSPACE);
    await service.follow(JUNO.id);

    expect([...stored.values()].map((each) => each.status)).toEqual([
      'ready',
      'ready',
    ]);
    expect(platform.createApp).toHaveBeenCalledTimes(2);
  });

  it('does nothing for a workspace that is not in Slack, or is leaving it', async () => {
    for (const connected of [null, connection().disconnected(NOW)]) {
      const { service, stored } = keeping({ connected });

      await service.followAll(WORKSPACE);
      await service.follow(JUNO.id);
      expect(stored.size).toBe(0);
    }
  });

  it('goes on with the others when Slack refuses one, and tries that one again', async () => {
    const failing = new UpstreamError('creating', 'ratelimited', 429);
    const { service, stored, platform } = keeping();

    platform.createApp.mockRejectedValueOnce(failing);
    await expect(service.followAll(WORKSPACE)).rejects.toBe(failing);
    expect(stored.get(ROWANS)?.status).toBe('ready');
    expect(stored.get(JUNOS)?.status).toBe('creating');

    await service.followAll(WORKSPACE);
    expect(stored.get(JUNOS)?.status).toBe('ready');
  });

  it('leaves an app to whoever creates it now', async () => {
    const { service, stored, platform } = keeping();

    stored.set(
      JUNOS,
      AgentSlackApp.claim({
        agentId: JUNO.id,
        workspaceId: WORKSPACE,
        slackTeamId: 'T1',
        name: 'Juno',
        at: NOW,
      }),
    );
    await expect(service.follow(JUNO.id)).rejects.toBeInstanceOf(
      SlackAppBeingCreatedError,
    );
    expect(platform.createApp).not.toHaveBeenCalled();
  });

  it('keeps where a person installs it when Slack wants one, and installs it later', async () => {
    const { service, stored, platform } = keeping();
    const installUrl = 'https://slack.com/oauth/v2/authorize?client_id=1';

    platform.install.mockResolvedValueOnce({
      kind: 'needs-person',
      installUrl,
    });
    await service.follow(JUNO.id);
    expect(stored.get(JUNOS)).toMatchObject({ status: 'waiting', installUrl });

    await service.follow(JUNO.id);
    expect(stored.get(JUNOS)?.status).toBe('ready');
    expect(platform.createApp).toHaveBeenCalledTimes(1);
  });

  it('renames the app only when the name changed', async () => {
    const { service, stored, platform, rename } = keeping();

    await service.follow(JUNO.id);
    await service.follow(JUNO.id);
    expect(platform.renameApp).not.toHaveBeenCalled();

    rename('Birch');
    await service.follow(JUNO.id);
    expect(platform.renameApp).toHaveBeenCalledOnce();
    expect(stored.get(JUNOS)?.name).toBe('Birch');
    expect(platform.setPicture).toHaveBeenCalledOnce();
  });

  it('gives the app the avatar of its agent, and again only when that changed', async () => {
    const { service, stored, platform, restyle } = keeping();

    await service.follow(JUNO.id);
    await service.follow(JUNO.id);
    expect(platform.setPicture).toHaveBeenCalledOnce();
    expect(stored.get(JUNOS)?.picture?.value).toBe('star-amber');

    restyle('clover', 'teal');
    await service.follow(JUNO.id);
    expect(platform.setPicture).toHaveBeenCalledTimes(2);
    expect(stored.get(JUNOS)?.picture?.value).toBe('clover-teal');
  });

  it('sends name and picture again when nobody knows whether Slack took them', async () => {
    const { service, stored, platform, restyle, wait } = keeping();

    await service.follow(JUNO.id);
    restyle('clover', 'teal');
    platform.setPicture.mockRejectedValueOnce(new Error('timed out'));
    await expect(service.follow(JUNO.id)).rejects.toThrow('timed out');

    restyle('star', 'amber');
    platform.setPicture.mockClear();
    await expect(service.follow(JUNO.id)).rejects.toBeInstanceOf(
      SlackAppBeingChangedError,
    );
    expect(platform.setPicture).not.toHaveBeenCalled();

    wait(60);
    await service.follow(JUNO.id);
    expect(platform.renameApp).toHaveBeenCalledOnce();
    expect(platform.setPicture).toHaveBeenCalledOnce();
    expect(stored.get(JUNOS)).toMatchObject({
      name: 'Juno',
      picture: { value: 'star-amber' },
      claimedAt: null,
    });
  });

  it('lets a second change wait while the first is at Slack', async () => {
    const { service, stored, platform, restyle } = keeping();

    platform.setPicture.mockImplementationOnce(async () => {
      restyle('clover', 'teal');
      await expect(service.follow(JUNO.id)).rejects.toBeInstanceOf(
        SlackAppBeingChangedError,
      );
    });
    await service.follow(JUNO.id);
    expect(stored.get(JUNOS)?.picture?.value).toBe('star-amber');

    await service.follow(JUNO.id);
    expect(stored.get(JUNOS)?.picture?.value).toBe('clover-teal');
  });

  it('installs no app that somebody changes now', async () => {
    const { service, stored, platform } = keeping();

    platform.install.mockResolvedValue({
      kind: 'needs-person',
      installUrl: null,
    });
    platform.setPicture.mockImplementationOnce(async () => {
      await expect(service.follow(JUNO.id)).rejects.toBeInstanceOf(
        SlackAppBeingChangedError,
      );
    });
    await service.follow(JUNO.id);

    expect(platform.install).toHaveBeenCalledOnce();
    expect(stored.get(JUNOS)).toMatchObject({
      status: 'waiting',
      picture: { value: 'star-amber' },
    });
  });

  it('gives each agent the look it has when its turn comes', async () => {
    const { service, stored, platform, restyle } = keeping();

    platform.createApp.mockImplementationOnce(async () => {
      restyle('clover', 'teal');

      return CREDENTIALS;
    });
    await service.followAll(WORKSPACE);

    expect(stored.get(JUNOS)?.picture?.value).toBe('clover-teal');
  });

  it('keeps an app that Slack gives no picture, and tries again only where that can help', async () => {
    const { service, stored, platform } = keeping();
    const refusing = (reason: string, retryable: boolean) =>
      platform.setPicture.mockRejectedValueOnce(
        new UpstreamError('calling Slack', reason, 200, retryable),
      );

    refusing('missing_scope', false);
    await service.follow(JUNO.id);
    expect(stored.get(JUNOS)).toMatchObject({ status: 'ready', picture: null });

    refusing('internal_error', true);
    await expect(service.follow(JUNO.id)).rejects.toThrow('internal_error');
    expect(stored.get(JUNOS)?.status).toBe('ready');
  });

  it('leaves Slack with every app, also when Slack takes the token no more', async () => {
    const { service, stored, platform, forgotten } = keeping({
      connected: connection().disconnected(NOW),
      deleteApp: async () => {
        throw new UpstreamError('deleting', 'token_revoked', null, false);
      },
    });

    stored.set(
      JUNOS,
      AgentSlackApp.claim({
        agentId: JUNO.id,
        workspaceId: WORKSPACE,
        slackTeamId: 'T1',
        name: 'Juno',
        at: NOW,
      }).created(await platform.createApp(AccessToken.of('xoxp-1'), 'Juno')),
    );
    await service.leave(WORKSPACE);

    expect(stored.size).toBe(0);
    expect(forgotten).toEqual(['ws_1']);
  });

  it('makes no second app at once where Slack may have made the first', async () => {
    const lost = new Error('The operation timed out');
    const { service, platform } = keeping();

    platform.createApp.mockRejectedValueOnce(lost);
    await expect(service.follow(JUNO.id)).rejects.toBe(lost);
    await expect(service.follow(JUNO.id)).rejects.toBeInstanceOf(
      SlackAppBeingCreatedError,
    );
    expect(platform.createApp).toHaveBeenCalledOnce();
  });

  it('leaves an app out that somebody removed in Slack, until a person asks for it', async () => {
    const { service, stored, platform } = keeping();

    await service.follow(JUNO.id);

    const ready = stored.get(JUNOS);

    if (!ready) {
      throw new Error('Juno has no app');
    }

    const removed = ready.removedAtSlack(NOW);

    stored.set(JUNOS, removed);
    await service.follow(JUNO.id);
    await service.followAll(WORKSPACE);
    expect(stored.get(JUNOS)?.status).toBe('waiting');

    platform.install.mockClear();
    await service.installed(removed);
    expect(platform.install).toHaveBeenCalledOnce();
    expect(stored.get(JUNOS)?.status).toBe('ready');
  });

  it.each(['disconnect', 'deleteAgents'] as const)(
    'deletes the app it just made when the other side goes meanwhile (%s)',
    async (goes) => {
      const deleteApp = vi.fn(async () => {});
      const { service, stored, platform, ...world } = keeping({ deleteApp });
      const make = platform.createApp.getMockImplementation();

      platform.createApp.mockImplementationOnce(async (token, name) => {
        world[goes]();

        return (make ?? platform.createApp)(token, name);
      });
      await service.follow(JUNO.id);

      expect(deleteApp).toHaveBeenCalledOnce();
      expect(platform.install).not.toHaveBeenCalled();
      expect(stored.size).toBe(0);
    },
  );

  it('forgets a workspace without a word to Slack', async () => {
    const deleteApp = vi.fn(async () => {});
    const { service, stored, forgotten } = keeping({ deleteApp });

    await service.followAll(WORKSPACE);
    await service.forget(WORKSPACE);

    expect(stored.size).toBe(0);
    expect(forgotten).toEqual(['ws_1']);
    expect(deleteApp).not.toHaveBeenCalled();
  });

  it('keeps an app that Slack could not delete just now', async () => {
    const { service, stored } = keeping({
      deleteApp: async () => {
        throw new UpstreamError('deleting', 'internal_error');
      },
    });

    await service.follow(JUNO.id);
    await expect(service.deleted(JUNO.id)).rejects.toThrow('internal_error');
    expect(stored.size).toBe(1);
  });
});
