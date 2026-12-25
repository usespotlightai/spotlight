import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { LinesWarmLines } from '@runs/infrastructure/acl/lines-warm-lines.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const lineNaming = (
  id: string,
  workspaceId: string,
  store: string | null,
): LineView =>
  partial<LineView>({
    id,
    workspaceId,
    runners: [],
    image: null,
    warmSandboxes: 1,
    repositories: [],
    workingCopies: store === null ? null : { store },
  });

describe('LinesWarmLines', () => {
  it('keeps the warm sandboxes of a line that names no store in its workspace’s store, asking each workspace once', async () => {
    const asked: string[] = [];
    const warm = await new LinesWarmLines(
      partial<LinesPort>({
        keepingWarmSandboxes: async () => [
          lineNaming('line_1', 'ws_1', null),
          lineNaming('line_2', 'ws_1', null),
          lineNaming('line_3', 'ws_2', 'pando-eu'),
        ],
      }),
      partial<WorkingCopyStoresPort>({
        ofWorkspace: async (workspaceId) => {
          asked.push(workspaceId.value);

          return WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-us'));
        },
      }),
      partial<TeamDirectoryPort>({}),
    ).keepingWarmSandboxes();

    expect(warm.map((each) => each.placement.workingCopies.toParts())).toEqual([
      { kind: 'store', store: 'pando-us' },
      { kind: 'store', store: 'pando-us' },
      { kind: 'store', store: 'pando-eu' },
    ]);
    expect(asked).toEqual(['ws_1']);
  });

  it('names the lines that are there and ask for warm sandboxes', async () => {
    const asking = LineId.of('line_1');
    const askingNoMore = LineId.of('line_2');
    const adapter = new LinesWarmLines(
      partial<LinesPort>({
        stored: async () => [
          { id: asking, warmSandboxes: 1 },
          { id: askingNoMore, warmSandboxes: 0 },
        ],
      }),
      partial<WorkingCopyStoresPort>({}),
      partial<TeamDirectoryPort>({}),
    );

    await expect(
      adapter.askingForWarmSandboxes([
        asking,
        askingNoMore,
        LineId.of('line_gone'),
      ]),
    ).resolves.toEqual([asking]);
  });

  describe('a line at an address', () => {
    const adapter = () =>
      new LinesWarmLines(
        partial<LinesPort>({
          ofTeam: async (teamId) =>
            teamId.value === 'team_acme'
              ? [
                  partial<LineView>({
                    ...lineNaming('line_1', 'ws_1', null),
                    key: 'delivery',
                    repositories: [
                      { repository: 'acme/widgets', setup: 'npm ci' },
                    ],
                  }),
                ]
              : [],
        }),
        partial<WorkingCopyStoresPort>({
          ofWorkspace: async () =>
            WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-us')),
        }),
        partial<TeamDirectoryPort>({
          inWorkspace: async () => [
            partial<TeamProfile>({ id: TeamId.of('team_acme'), key: 'acme' }),
          ],
        }),
      );

    it('finds the line by team key and line key, in the workspace’s store when the line names none', async () => {
      const line = await adapter().at(
        WorkspaceId.of('ws_1'),
        TeamAddress.parse('acme/delivery'),
      );

      expect(line?.id.value).toBe('line_1');
      expect(line?.checkouts).toEqual([
        {
          path: 'widgets',
          setup: 'npm ci',
          repository: Repository.of('acme/widgets'),
        },
      ]);
      expect(line?.placement.workingCopies.toParts()).toEqual({
        kind: 'store',
        store: 'pando-us',
      });
    });

    it('finds no line of an unknown team or key', async () => {
      await expect(
        adapter().at(
          WorkspaceId.of('ws_1'),
          TeamAddress.parse('other/delivery'),
        ),
      ).resolves.toBeNull();
      await expect(
        adapter().at(WorkspaceId.of('ws_1'), TeamAddress.parse('acme/review')),
      ).resolves.toBeNull();
    });
  });
});
