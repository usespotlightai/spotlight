import type { TeamProfile } from '@identity/application/ports/team-directory.port';
import type { DirectoryWorkspace } from '@identity/application/ports/workspace-directory.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AgentInbox } from '@work/application/services/agent-inbox.service';
import { OfferNamingAgents } from '@work/application/services/offer-naming-agents.service';
import { describe, expect, it, vi } from 'vitest';

describe('OfferNamingAgents', () => {
  it('offers it to each team of each page of workspaces', async () => {
    const offerNaming = vi.fn(async () => {});
    const workspaces = ['ws_1', 'ws_2'].map((id) =>
      partial<DirectoryWorkspace>({ id: WorkspaceId.of(id) }),
    );

    await new OfferNamingAgents(
      {
        find: async () => null,
        list: async ({ after }) => ({
          items: workspaces.slice(
            after === null ? 0 : 1,
            after === null ? 1 : 2,
          ),
          next: after === null ? 'ws_1' : null,
        }),
      },
      {
        find: async () => null,
        inWorkspace: async (id) => [
          partial<TeamProfile>({ id: TeamId.of(`team_of_${id.value}`) }),
        ],
      },
      partial<AgentInbox>({ offerNaming }),
      { inTransaction: (work) => work() },
    ).everywhere();

    expect(offerNaming.mock.calls).toEqual([
      [WorkspaceId.of('ws_1'), TeamId.of('team_of_ws_1')],
      [WorkspaceId.of('ws_2'), TeamId.of('team_of_ws_2')],
    ]);
  });
});
