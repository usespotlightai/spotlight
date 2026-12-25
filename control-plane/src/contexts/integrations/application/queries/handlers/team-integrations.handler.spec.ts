import type {
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import type { ConnectedIntegrationsPort } from '@integrations/application/ports/connected-integrations.port';
import type {
  TeamIntegrationReading,
  TeamIntegrationReadingsPort,
} from '@integrations/application/ports/team-integration-readings.port';
import { TeamIntegrationsHandler } from '@integrations/application/queries/handlers/team-integrations.handler';
import { TeamIntegrationsQuery } from '@integrations/application/queries/team-integrations.query';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const TEAM = partial<TeamWorkspaceMembership>({
  teamId: TeamId.of('team_1'),
  workspaceId: WorkspaceId.of('ws_1'),
});

const reading = (
  over: {
    workspace?: null;
    defined?: boolean;
    linkedAccount?: string | null;
    refreshFailedAt?: Date;
    requiresConnection?: boolean;
    ownClient?: string;
    client?: string;
    spec?: boolean;
    uses?: readonly string[];
    undecided?: boolean;
  } = {},
) =>
  new TeamIntegrationsHandler(
    partial<WorkspaceAccessPort>({
      inWorkspaceOfTeam: vi.fn(async () =>
        over.workspace === null ? null : TEAM,
      ),
    }),
    {
      ofTeam: vi.fn(async (): Promise<readonly TeamIntegrationReading[]> =>
        over.defined === false
          ? []
          : [
              {
                integration: 'linear',
                name: 'Linear',
                logo: 'https://example.com/linear.svg',
                path: 'integrations/linear',
                requiresConnection: over.requiresConnection ?? false,
                ownClient: over.ownClient ?? null,
                actsAs: 'team',
                tokenGoesTo: goingTo(
                  'https://api.linear.app',
                  ...(over.uses ?? []),
                ),
                spec: over.spec
                  ? {
                      kind: 'openapi',
                      tools: 19,
                      readAt: new Date('2026-10-05T12:00:00.000Z'),
                      problem: null,
                    }
                  : null,
              },
            ],
      ),
    } satisfies TeamIntegrationReadingsPort,
    {
      ofTeam: vi.fn(async () =>
        over.linkedAccount === undefined
          ? []
          : [
              {
                integration: 'linear',
                linkedAccount: over.linkedAccount,
                client: over.client ?? 'client_1',
                refreshFailedAt: over.refreshFailedAt ?? null,
                agreed: over.undecided
                  ? null
                  : goingTo('https://api.linear.app'),
              },
            ],
      ),
    } satisfies ConnectedIntegrationsPort,
  );

const query = () => new TeamIntegrationsQuery('team_1', 'user_1');

describe('TeamIntegrationsHandler', () => {
  it('says which integrations the team has', async () => {
    const read = await reading().execute(query());

    expect(read?.integrations.map((each) => each.integration)).toEqual([
      'linear',
    ]);
  });

  it('says how many tools the API spec it names lists, and when it was read', async () => {
    const read = await reading({ spec: true }).execute(query());

    expect(read?.integrations[0]?.spec).toEqual({
      kind: 'openapi',
      tools: 19,
      readAt: '2026-10-05T12:00:00.000Z',
      problem: null,
    });
    expect(
      (await reading().execute(query()))?.integrations[0]?.spec,
    ).toBeNull();
  });

  it('says the mark its definition names', async () => {
    const read = await reading().execute(query());

    expect(read?.integrations[0]?.logo).toBe('https://example.com/linear.svg');
  });

  it('says which resource defines each integration', async () => {
    const read = await reading().execute(query());

    expect(read?.integrations[0]?.path).toBe('integrations/linear');
  });

  it('says an integration is disconnected where it requires a connection and the team has not authorized it', async () => {
    const read = await reading({ requiresConnection: true }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionStatus: 'disconnected',
      linkedAccount: null,
    });
  });

  it('says an integration is connected, and the account name of the team, once the team has authorized it', async () => {
    const read = await reading({
      requiresConnection: true,
      linkedAccount: 'Acme',
    }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionStatus: 'connected',
      linkedAccount: 'Acme',
    });
  });

  it('names each host the integration uses now that the team account is not allowed for', async () => {
    const team = {
      requiresConnection: true,
      linkedAccount: 'Acme',
      uses: ['https://files.example.com'],
    };

    expect(
      (await reading(team).execute(query()))?.integrations[0],
    ).toMatchObject({
      connectionStatus: 'connected',
      connectionProblem: 'new-host',
      newHosts: ['files.example.com'],
    });
    expect(
      (await reading({ ...team, uses: [] }).execute(query()))?.integrations[0],
    ).toMatchObject({ connectionProblem: null, newHosts: [] });
  });

  it('names no host while nobody has decided what a connection from before agreed to', async () => {
    const read = await reading({
      requiresConnection: true,
      linkedAccount: 'Acme',
      uses: ['https://files.example.com'],
      undecided: true,
    }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionProblem: null,
      newHosts: [],
    });
  });

  it('says an integration is disconnected once refreshing the team’s connection failed', async () => {
    const read = await reading({
      requiresConnection: true,
      linkedAccount: 'Acme',
      refreshFailedAt: new Date('2026-11-07T10:00:00.000Z'),
    }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionStatus: 'disconnected',
      connectionProblem: 'refresh-failed',
    });
  });

  it('says the team connection was made through another OAuth client than the definition names now', async () => {
    const read = await reading({
      requiresConnection: true,
      linkedAccount: 'Acme',
      ownClient: 'lin_new',
      client: 'lin_old',
    }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionStatus: 'disconnected',
      connectionProblem: 'other-client',
    });
  });

  it('keeps a connection made through the client the definition names', async () => {
    const read = await reading({
      requiresConnection: true,
      linkedAccount: 'Acme',
      ownClient: 'lin_new',
      client: 'lin_new',
    }).execute(query());

    expect(read?.integrations[0]).toMatchObject({
      connectionStatus: 'connected',
      connectionProblem: null,
    });
  });

  it('says an integration needs no connection where it requires none', async () => {
    const read = await reading().execute(query());

    expect(read?.integrations[0]?.connectionStatus).toBe('not-required');
  });

  it('lists nothing where the team has no integrations', async () => {
    const read = await reading({ defined: false }).execute(query());

    expect(read).toEqual({ integrations: [] });
  });

  it('answers with nothing where the team is not the caller’s', async () => {
    expect(await reading({ workspace: null }).execute(query())).toBeNull();
  });
});
