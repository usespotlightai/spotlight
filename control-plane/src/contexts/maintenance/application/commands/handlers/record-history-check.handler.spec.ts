import { RecordHistoryCheckHandler } from '@maintenance/application/commands/handlers/record-history-check.handler';
import { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/correction-pattern.fake-spec';
import { CorrectionPatternVersionConflictError } from '@maintenance/domain/exceptions/correction-pattern-version-conflict.error';
import type { CorrectionPatternRepository } from '@maintenance/domain/repositories/correction-pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-20T10:00:00.000Z');

const COMMAND = new RecordHistoryCheckCommand('run_1', 'runner_1', 'npm test', [
  {
    correctionId: 'pattern_1_1',
    outcome: 'caught',
    paths: ['src/a.ts'],
    pathsOmitted: 0,
  },
]);

const handlerWith = (conflicts: number) => {
  const read = aFiledPattern('pattern_1', AT);
  const latest = aFiledPattern('pattern_1', AT);
  const saved: CorrectionPattern[] = [];
  let refused = 0;
  const handler = new RecordHistoryCheckHandler(
    partial<CheckedRuns>({
      held: async () => ({ pattern: read, setups: new Map() }),
    }),
    partial<CorrectionPatternRepository>({
      find: async () => latest,
      save: async (pattern) => {
        if (refused < conflicts) {
          refused += 1;
          throw new CorrectionPatternVersionConflictError();
        }
        saved.push(pattern);
      },
    }),
    { now: () => AT, sleep: async () => {} },
  );

  return { handler, saved };
};

describe('recording a history check', () => {
  it('records the check on the pattern as it is now when a correction joined it meanwhile', async () => {
    const { handler, saved } = handlerWith(1);

    await expect(handler.execute(COMMAND)).resolves.toMatchObject({
      caught: 1,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.historyCheck?.command).toBe('npm test');
  });

  it('gives up after a few conflicts in a row', async () => {
    const { handler, saved } = handlerWith(3);

    await expect(handler.execute(COMMAND)).rejects.toThrow(
      new CorrectionPatternVersionConflictError().message,
    );
    expect(saved).toEqual([]);
  });
});
