import { judgeChangeResultOf } from '@replays/domain/services/judge-change-result';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { describe, expect, it } from 'vitest';

// Judge proposal 553ccc2c (qa-tidepool #705): re-judging only, the accepted side not read.
const figures = (sentBackSucceeded: number, discordantTasks: number) =>
  figuresOf({
    runs: 0,
    succeeded: 0,
    pairedTasks: 7,
    discordantTasks,
    uncorrectedTasks: 0,
    sentBackRuns: 28,
    sentBackSucceeded,
    sentBackTasks: 18,
  });

describe('judgeChangeResultOf (R11-P3-10)', () => {
  it('reads each re-judging share before and after against its bar', () => {
    expect(
      judgeChangeResultOf(
        figures(22, 3),
        figures(9, 1),
        CalibrationStandard.of({}),
      ),
    ).toEqual([
      {
        side: 'accepted',
        before: null,
        after: null,
        bar: 0.7,
        atMost: false,
        meets: null,
      },
      {
        side: 'sent-back',
        before: 22 / 28,
        after: 9 / 28,
        bar: 0.3,
        atMost: true,
        meets: false,
      },
      {
        side: 'discordance',
        before: 3 / 7,
        after: 1 / 7,
        bar: 0.2,
        atMost: true,
        meets: true,
      },
    ]);
  });
});
