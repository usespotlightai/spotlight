import type { LinesPort } from '@maintenance/application/ports/lines.port';
import { ReadGroupingSpendHandler } from '@maintenance/application/queries/handlers/read-grouping-spend.handler';
import { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import {
  ESTIMATED,
  ESTIMATED_SESSION_USD,
  GroupingSpend,
  type SessionCharge,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-12T02:19:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const usd = (amount: number) => reported({ amount, currency: 'USD' });

// What team_1 with two lines, so a cap of 10 USD, reads after these sessions of December, with three tasks that wait until January.
const read = (charges: readonly SessionCharge[], viewer = 'user_1') => {
  const spend = charges.reduce(
    (spent, charge, at) =>
      spent.reserve(`s${at}`, 1_000).settled(`s${at}`, charge),
    GroupingSpend.none({
      teamId: TeamId.of('team_1'),
      workspaceId: WORKSPACE,
      at: NOW,
    }),
  );

  return new ReadGroupingSpendHandler(
    new MaintenanceAccess({
      maySpend: async () => false,
      viewerOf: async (team, user) =>
        team.value === 'team_1' && user.value === 'user_1'
          ? { workspaceId: WORKSPACE, by: user }
          : null,
    }),
    partial<GroupingSpendRepository>({
      of: async (team, month) =>
        charges.length > 0 && team.value === 'team_1' && month === '2026-12'
          ? spend
          : null,
    }),
    partial<TaskGroupingRepository>({
      heldFrom: async (team, at) =>
        team.value === 'team_1' &&
        at.toISOString() === '2027-01-01T00:00:00.000Z'
          ? 3
          : 0,
    }),
    partial<LinesPort>({
      countOfTeam: async (team) => (team.value === 'team_1' ? 2 : 0),
    }),
    { now: () => NOW, sleep: async () => {} },
  ).execute(new ReadGroupingSpendQuery('team_1', viewer));
};

describe('ReadGroupingSpendHandler', () => {
  it('says what the team spent this month, and how many sessions had no price or cost', async () => {
    expect(
      await read([usd(1.5), reported(null), ESTIMATED, ESTIMATED]),
    ).toEqual({
      month: '2026-12',
      spentUsd: 1.5 + 3 * ESTIMATED_SESSION_USD,
      unpriced: 1,
      estimated: 2,
      capUsd: 10,
      lines: 2,
      heldTasks: 0,
      heldUntil: null,
    });
  });

  it('says nothing is spent in a month with no session', async () => {
    expect(await read([])).toMatchObject({
      spentUsd: 0,
      unpriced: 0,
      estimated: 0,
      heldTasks: 0,
      heldUntil: null,
    });
  });

  it('says how many tasks wait, and until when, only once the cap is spent', async () => {
    expect(await read([usd(9.99)])).toMatchObject({
      heldTasks: 0,
      heldUntil: null,
    });
    expect(await read([usd(10)])).toMatchObject({
      heldTasks: 3,
      heldUntil: '2027-01-01T00:00:00.000Z',
    });
  });

  it('says nothing to a person who is not on the team', async () => {
    await expect(read([usd(1)], 'user_9')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });
});
