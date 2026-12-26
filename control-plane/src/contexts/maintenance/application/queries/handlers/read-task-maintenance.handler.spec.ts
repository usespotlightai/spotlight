import type { PatternDetailDto } from '@maintenance/application/dto/maintenance.dto';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { ReadTaskMaintenanceHandler } from '@maintenance/application/queries/handlers/read-task-maintenance.handler';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const PATTERN = aFiledPattern('p1', new Date('2026-12-04T12:00:00Z'));

const readBy = (person: string) =>
  new ReadTaskMaintenanceHandler(
    new MaintenanceAccess({
      viewerOf: async (_teamId, by) => ({
        workspaceId: PATTERN.workspaceId,
        by,
      }),
      maySpend: async (teamId, by) =>
        teamId.equals(PATTERN.teamId) && by.value === 'user_member',
    }),
    partial<WorkPort>({
      task: async (id) =>
        partial<NonNullable<Awaited<ReturnType<WorkPort['task']>>>>({
          id,
          teamId: PATTERN.teamId,
          workspaceId: PATTERN.workspaceId,
        }),
    }),
    partial<PatternRepository>({ fixedIn: async () => PATTERN }),
    partial<PatternViews>({
      detail: async (_pattern, mayFile) =>
        partial<PatternDetailDto>({
          filingBlock: mayFile ? null : 'may-not-file',
        }),
    }),
  ).execute(
    new ReadTaskMaintenanceQuery(PATTERN.teamId.value, 'fix_p1', person),
  );

describe('the pattern a maintenance task fixes', () => {
  it.each([
    ['user_member', null],
    ['user_outsider', 'may-not-file'],
  ])('tells %s whether they may file it', async (person, filingBlock) => {
    expect(await readBy(person)).toMatchObject({ filingBlock });
  });
});
