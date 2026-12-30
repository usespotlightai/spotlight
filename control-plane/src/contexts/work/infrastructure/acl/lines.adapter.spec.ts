import type {
  LineView,
  StationKindView,
  StationView,
} from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { LinesLineMaps } from '@work/infrastructure/acl/lines.adapter';
import { describe, expect, it } from 'vitest';

const station = (kind: StationKindView, position: number): StationView =>
  partial<StationView>({
    id: `station_${kind}`,
    key: kind,
    name: kind,
    kind,
    position,
    description: null,
    passesTo: [],
    ends: false,
    harness: null,
    model: null,
    effort: null,
    profile: null,
    agentPrompt: null,
    check: null,
    runners: [],
    judge: null,
    tools: [],
    skills: [],
  });

const lineNaming = (key: string, store: string | null): LineView =>
  partial<LineView>({
    id: `line_${key}`,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    key,
    name: key,
    role: null,
    stations: [station('backlog', 0), station('completed', 1)],
    reactions: [],
    repositories: [],
    image: null,
    reviews: null,
    runners: [],
    workingCopies: store === null ? null : { store },
    defaultAssignee: null,
    defaultAgent: null,
    source: null,
  });

const mapsOf = (
  views: readonly LineView[],
  asked: string[] = [],
): LinesLineMaps =>
  new LinesLineMaps(
    partial<LinesPort>({
      ofTeam: async () => views,
      find: async () => views[0] ?? null,
    }),
    partial<WorkingCopyStoresPort>({
      ofWorkspace: async (workspaceId) => {
        asked.push(workspaceId.value);

        return WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-us'));
      },
    }),
  );

describe('LinesLineMaps', () => {
  it('keeps the working copies of a line that names no store in the workspace’s store, and of one that names a store in that store', async () => {
    const maps = await mapsOf([
      lineNaming('delivery', null),
      lineNaming('review', 'pando-eu'),
    ]).ofTeam(TeamId.of('team_1'));

    expect(maps.map((each) => each.placement.workingCopies.toParts())).toEqual([
      { kind: 'store', store: 'pando-us' },
      { kind: 'store', store: 'pando-eu' },
    ]);
  });

  it('asks for the workspace’s store once for the lines that name none, and not for a line that names one', async () => {
    const asked: string[] = [];

    await mapsOf(
      [lineNaming('delivery', null), lineNaming('triage', null)],
      asked,
    ).ofTeam(TeamId.of('team_1'));
    await mapsOf([lineNaming('review', 'pando-eu')], asked).find(
      LineId.of('line_review'),
    );

    expect(asked).toEqual(['ws_1']);
  });
});
