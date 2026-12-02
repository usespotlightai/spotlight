import { ReadCheckCorrectionsHandler } from '@maintenance/application/queries/handlers/read-check-corrections.handler';
import { ReadCheckCorrectionsQuery } from '@maintenance/application/queries/read-check-corrections.query';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-20T10:00:00.000Z');

const askedFor = async (replayedAsOf: Date | null): Promise<string[]> => {
  const asked: string[] = [];
  await new ReadCheckCorrectionsHandler(
    partial<CheckedRuns>({
      held: async () => ({
        pattern: aFiledPattern('pattern_1', AT),
        setups: new Map(),
        replayedAsOf,
      }),
    }),
    partial<CorrectionRepository>({
      find: async (ids: readonly CorrectionId[]) => {
        asked.push(...ids.map((each) => each.value));
        return [];
      },
    }),
  ).execute(new ReadCheckCorrectionsQuery('run_1', 'runner_1'));

  return asked;
};

describe('reading the corrections a check runs against', () => {
  it('reads every correction of the pattern for a task’s run', async () => {
    expect(await askedFor(null)).toHaveLength(3);
  });

  it('reads only the corrections made before a replay’s original started', async () => {
    expect(await askedFor(new Date(AT.getTime() - 1))).toEqual([]);
    expect(await askedFor(AT)).toHaveLength(3);
  });
});
