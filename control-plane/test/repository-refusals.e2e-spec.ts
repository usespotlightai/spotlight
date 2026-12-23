import { RepositoryRefusalsVersionConflictError } from '@maintenance/domain/exceptions/repository-refusals-version-conflict.error';
import { DrizzleRepositoryRefusalsRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/repository-refusals.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const API = Repository.of('acme/api');
const DOCS = Repository.of('acme/docs');
const WORKSPACE = WorkspaceId.of('ws_1');

let database: TestDatabase;
let refusals: DrizzleRepositoryRefusalsRepository;

beforeAll(async () => {
  database = await openDatabase('repository_refusals');
  refusals = new DrizzleRepositoryRefusalsRepository(
    new DrizzleContext(database.db),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('storing the repositories GitHub refuses a team', () => {
  it('keeps them and when the first was refused, until each was read', async () => {
    const team = { teamId: TeamId.of('team_1'), workspaceId: WORKSPACE };

    await refusals.save(
      (await refusals.forTeamLocked(team)).answered({
        read: [],
        refused: [API, DOCS],
        at: NOW,
      }),
    );
    const refused = await refusals.forTeamLocked(team);

    expect(refused.repositories).toEqual([API, DOCS]);
    expect(refused.since).toEqual(NOW);

    await refusals.save(
      refused.answered({ read: [API, DOCS], refused: [], at: NOW }),
    );
    const read = await refusals.forTeamLocked(team);

    expect(read.repositories).toEqual([]);
    expect(read.since).toBeNull();
  });

  it('does not write over what changed since it was read, and goes with its workspace', async () => {
    const team = { teamId: TeamId.of('team_2'), workspaceId: WORKSPACE };
    const read = await refusals.forTeamLocked(team);
    const refused = read.answered({ read: [], refused: [API], at: NOW });

    await refusals.save(refused);
    await expect(refusals.save(refused)).rejects.toThrow(
      RepositoryRefusalsVersionConflictError,
    );

    for (const each of await refusals.ofWorkspace(WORKSPACE)) {
      await refusals.remove(each);
    }
    expect(await refusals.ofTeam(team.teamId)).toEqual([]);
  });
});
