import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { JUDGE, NOW, STATION } from '@replays/domain/replays.fake-spec';
import {
  sideBySideJudgingRow,
  toSideBySideJudging,
} from '@replays/infrastructure/persistence/drizzle/mappers/side-by-side-judging.mapper';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const asked = (judgedBy: string | null) =>
  SideBySideJudging.requested({
    runId: RunId.of('run_1'),
    otherRunId: RunId.of('run_2'),
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    criteria: JUDGE,
    reference: RunId.of('run_accepted'),
    referenceStacks: ['cs_1'],
    judgedBy,
    now: NOW,
  });

const read = (judging: SideBySideJudging) =>
  toSideBySideJudging(sideBySideJudgingRow(judging));

describe('a stored side-by-side judging', () => {
  it('reads back as it was stored', () => {
    const waiting = asked('judge_1').leaseJob(NOW).waitJob(NOW);

    expect(read(waiting)).toEqual(waiting);
  });

  it('keeps the judge it was asked of, or that its first session named, so another judge ends it', () => {
    for (const stored of [
      asked('judge_1'),
      asked(null).judgedOn('judge_1', NOW),
    ]) {
      expect(read(stored).judgedBy).toBe('judge_1');
      expect(read(stored).judgedOn('judge_2', NOW).failure?.code).toBe(
        'judge-changed',
      );
    }
  });
});
