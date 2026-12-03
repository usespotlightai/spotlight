import { toDuplicateCheck } from '@memory/infrastructure/persistence/drizzle/mappers/duplicate-check.mapper';
import type { duplicateCheck } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof duplicateCheck.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const VERDICT = { proposal: 'memory_1', repeats: null, reason: 'New.' };

const aRow = (over: Partial<Row> = {}): Row => ({
  runId: 'run_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  taskId: 'task_1',
  setId: 'set_1',
  createdAt: AT,
  state: 'pending',
  jobAttempts: 0,
  jobDueAt: null,
  waitingSince: null,
  question: null,
  verdicts: [],
  version: 0,
  ...over,
});

describe('toDuplicateCheck', () => {
  it('reads a compared check', () => {
    const check = toDuplicateCheck(aRow({ state: 'compared' }));

    expect(check.state).toBe('compared');
    expect(check.verdicts).toEqual([]);
  });

  it.each(['pending', 'failed'] as const)(
    'rejects a %s check with verdicts',
    (state) => {
      expect(() =>
        toDuplicateCheck(aRow({ state, verdicts: [VERDICT] })),
      ).toThrow(
        new InconsistentStateError(
          'duplicate check',
          'has verdicts it did not ask for',
        ),
      );
    },
  );
});
