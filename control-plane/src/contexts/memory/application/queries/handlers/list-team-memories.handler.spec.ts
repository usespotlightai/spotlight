import type {
  MemoryCriteria,
  MemoryListingPort,
} from '@memory/application/ports/memory-listing.port';
import type { PeoplePort } from '@memory/application/ports/people.port';
import { ListTeamMemoriesHandler } from '@memory/application/queries/handlers/list-team-memories.handler';
import {
  ListTeamMemoriesQuery,
  type MemoryListing,
} from '@memory/application/queries/list-team-memories.query';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import type { TeamMemoryViews } from '@memory/application/services/team-memory-views.service';
import type { MemoryRepository } from '@memory/domain/repositories/memory.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOTHING_NARROWED: MemoryListing = {
  status: null,
  kind: null,
  lineId: null,
  stationId: null,
  repository: null,
  path: null,
  search: null,
  limit: null,
};

const criteriaFor = async (
  listing: Partial<MemoryListing>,
): Promise<MemoryCriteria[]> => {
  const asked: MemoryCriteria[] = [];

  await new ListTeamMemoriesHandler(
    new MemoryAccess(
      partial<PeoplePort>({
        viewerOf: async () => ({
          workspaceId: WorkspaceId.of('ws_1'),
          by: UserId.of('user_1'),
        }),
      }),
      partial({}),
    ),
    partial<MemoryListingPort>({
      listed: async (_team, criteria) => {
        asked.push(criteria);
        return [];
      },
    }),
    partial<MemoryRepository>({ findAll: async () => [] }),
    partial<TeamMemoryViews>({ summaries: async () => [] }),
  ).execute(
    new ListTeamMemoriesQuery('team_1', 'user_1', {
      ...NOTHING_NARROWED,
      ...listing,
    }),
  );

  return asked;
};

describe('listing the memories of a team', () => {
  it('asks the reader for no more than the caller wants, before it loads any', async () => {
    expect(await criteriaFor({ search: 'retry queue', limit: 5 })).toEqual([
      expect.objectContaining({ limit: 5 }),
    ]);
  });

  it('asks for every memory when the caller sets no limit', async () => {
    expect(await criteriaFor({})).toEqual([
      expect.objectContaining({ limit: null }),
    ]);
  });
});
