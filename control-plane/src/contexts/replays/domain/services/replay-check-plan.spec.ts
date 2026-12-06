import {
  checkReplaysOf,
  checkShortfallOf,
} from '@replays/domain/services/replay-check-plan';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const RUNS = ['run_1', 'run_2', 'run_3'].map((each) => RunId.of(each));

const usd = (amount: number) => Money.of(amount, 'USD');

describe('what a check about to start would replay (R7-5)', () => {
  it('replays every run of its set, and the live config on them, when it reuses no search replay', () => {
    expect(checkReplaysOf({ setRuns: RUNS, reused: null, repeats: 1 })).toEqual(
      { tasks: 3, baselineRepeats: 3 },
    );
  });

  it('replays only the runs no reused replay covers, against the reused baseline', () => {
    const reused = partial<ReusedReplays>({
      covers: (run: RunId) => run.value === 'run_1',
    });

    expect(checkReplaysOf({ setRuns: RUNS, reused, repeats: 2 })).toEqual({
      tasks: 2,
      baselineRepeats: null,
    });
  });
});

describe('a check whose ceiling cannot pay for the gain test (R7-5)', () => {
  it('needs the price of 5 paired tasks, with headroom, over the change and its baseline', () => {
    // 5 tasks × (1 + 3) runs × $0.25 × 1.5
    expect(
      checkShortfallOf({
        ceiling: usd(2),
        perRun: usd(0.25),
        tasks: 30,
        repeats: 1,
        baselineRepeats: 3,
      }),
    ).toEqual(usd(7.5));
  });

  it('is short of nothing within its ceiling, or before any run of the live config was priced', () => {
    const plan = { tasks: 30, repeats: 1, baselineRepeats: 3 };

    expect(
      checkShortfallOf({ ...plan, ceiling: usd(8), perRun: usd(0.1) }),
    ).toBeNull();
    expect(
      checkShortfallOf({ ...plan, ceiling: usd(2), perRun: null }),
    ).toBeNull();
  });
});
