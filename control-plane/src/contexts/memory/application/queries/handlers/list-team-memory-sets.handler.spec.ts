import { createHash } from 'node:crypto';

import type { LinesPort } from '@memory/application/ports/lines.port';
import type { MemoryFoldersPort } from '@memory/application/ports/memory-folders.port';
import type { PeoplePort } from '@memory/application/ports/people.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import { ListTeamMemorySetsHandler } from '@memory/application/queries/handlers/list-team-memory-sets.handler';
import { ListTeamMemorySetsQuery } from '@memory/application/queries/list-team-memory-sets.query';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type {
  LineLayout,
  PlaceKeys,
} from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const TEAM = TeamId.of('team_1');
const VIEWER = UserId.of('user_1');
const AT = new Date('2026-12-01T09:00:00.000Z');
const DELIVERY = LineId.of('line_1');
const IMPLEMENTATION = StationId.of('station_1');
const LAYOUT: readonly LineLayout[] = [
  {
    id: DELIVERY,
    key: 'delivery',
    stations: [{ id: IMPLEMENTATION, key: 'implementation' }],
  },
];

const setOf = (
  id: string,
  keys: PlaceKeys,
  source: MemorySetSource | null,
  writable: boolean,
): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    keys,
    source,
    writable,
    files: [
      {
        name: MemoryName.of('upload-retries'),
        file: MemoryFile.of({
          content: 'Retry uploads.\n',
          digest: createHash('sha256').update('Retry uploads.').digest('hex'),
          body: MemoryBody.of('Retry uploads.'),
          repository: null,
          paths: [],
        }),
      },
    ],
    lines: LAYOUT,
    revisions: () => MemoryRevisionId.of(`revision_${id}`),
    at: AT,
    by: ChangeActor.spotlight(WORKSPACE),
  });

const HANDBOOK = MemorySetSource.of({
  repository: 'acme/handbook',
  path: 'memory/core',
});

const listed = (
  sets: readonly MemorySet[],
  lines: readonly LineLayout[],
  viewer: boolean = true,
) =>
  new ListTeamMemorySetsHandler(
    new MemoryAccess(
      partial<PeoplePort>({
        viewerOf: async () =>
          viewer ? { workspaceId: WORKSPACE, by: VIEWER } : null,
      }),
      partial<WorkPort>({}),
    ),
    partial<MemorySetRepository>({ ofTeam: async () => sets }),
    new MemorySetResources(
      partial<LinesPort>({
        ofTeam: async () =>
          lines.map((line) => ({
            id: line.id,
            key: line.key,
            name: line.key,
            stations: line.stations.map((each) => ({
              ...each,
              name: each.key,
            })),
            repositories: [],
          })),
      }),
      partial<MemoryFoldersPort>({}),
    ),
  ).execute(new ListTeamMemorySetsQuery(TEAM.value, VIEWER.value));

describe('the memory sets of a team, as the web lists them', () => {
  it('says where each applies, which folder sends its files and whether Spotlight can propose memories there', async () => {
    expect(
      await listed(
        [
          setOf('set_team', { line: null, station: null }, null, false),
          setOf(
            'set_station',
            { line: 'delivery', station: 'implementation' },
            HANDBOOK,
            true,
          ),
        ],
        LAYOUT,
      ),
    ).toEqual([
      {
        setId: 'set_team',
        line: null,
        station: null,
        source: null,
        writable: false,
        warnings: [],
      },
      {
        setId: 'set_station',
        line: 'delivery',
        station: 'implementation',
        source: { repository: 'acme/handbook', path: 'memory/core' },
        writable: true,
        warnings: [],
      },
    ]);
  });

  it('warns about a folder Spotlight cannot write to and a line that is gone', async () => {
    const set = firstOf(
      await listed(
        [
          setOf(
            'set_line',
            { line: 'delivery', station: null },
            HANDBOOK,
            false,
          ),
        ],
        [],
      ),
    );

    expect(present(set).warnings.map((each) => each.reason)).toEqual([
      'the line delivery no longer exists, so these memories apply nowhere',
      'files do not match acme/handbook/memory/core, so Spotlight cannot add memories here',
    ]);
  });

  it('is not found for someone outside the team', async () => {
    await expect(listed([], LAYOUT, false)).rejects.toMatchObject({
      kind: 'not-found',
    });
  });
});
