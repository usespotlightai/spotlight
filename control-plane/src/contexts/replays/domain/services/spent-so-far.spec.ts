import {
  aReplay,
  aSearch,
  candidateOf,
  measuresOf,
  NOW,
  runIds,
  searchRunIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  ceilingStopsJudging,
  judgingAtCeilingOf,
  replaySpentSoFar,
  endedCalibrationsShownSince,
  searchSpentSoFar,
} from '@replays/domain/services/spent-so-far';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const seedReplay = () =>
  aReplay({
    id: 'replay_seed',
    candidate: candidateOf('live'),
    repeats: 2,
    calibration: true,
    ceiling: 50,
  })
    .reserving(slots(1), runIds(), new Date())
    .measure(RunId.of('replay_run_0'), measuresOf(0.5), NOW);

describe('searchSpentSoFar', () => {
  it('counts the runs of a replay still running and judging them, which the search records only later (R10-10)', () => {
    const search = aSearch({ calibrates: true });

    expect(search.spent.amount).toBe(0);
    expect(
      searchSpentSoFar(search, [seedReplay()], [Money.of(0.25, 'USD')]).amount,
    ).toBeCloseTo(0.75);
  });

  it('counts an ended replay once, as the search recorded it', () => {
    const search = aSearch({ calibrates: true }).recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(2, 'USD'), unpriced: 0 },
      NOW,
      searchRunIds(),
      true,
    );

    expect(searchSpentSoFar(search, [seedReplay()], []).amount).toBeCloseTo(2);
  });

  it('leaves out judging in another currency', () => {
    expect(searchSpentSoFar(aSearch(), [], [Money.of(1, 'EUR')]).amount).toBe(
      0,
    );
  });
});

describe('replaySpentSoFar', () => {
  it('adds judging to the runs of a calibration outside a search (R10-10)', () => {
    expect(
      replaySpentSoFar(seedReplay(), [Money.of(0.25, 'USD')]).amount,
    ).toBeCloseTo(0.75);
  });
});

describe('endedCalibrationsShownSince (F10)', () => {
  it('shows a calibration that ended within the week', () => {
    expect(endedCalibrationsShownSince(NOW)).toEqual(
      new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1_000),
    );
  });
});

describe('ceilingStopsJudging (R11-P1-78)', () => {
  const usd = (amount: number) => Money.of(amount, 'USD');
  const running = { current: 'running' } as const;

  it('stops judging a replay at its ceiling, or one of a search that stopped at its own', () => {
    expect(
      ceilingStopsJudging({ current: 'ceiling-reached' }, null, null),
    ).toBe(true);
    expect(
      ceilingStopsJudging(running, { stopReason: 'ceiling-reached' }, null),
    ).toBe(true);
  });

  it('stops judging once what was spent so far meets the ceiling, and not before', () => {
    expect(
      ceilingStopsJudging(
        running,
        { stopReason: null },
        {
          spent: usd(57),
          ceiling: usd(57),
        },
      ),
    ).toBe(true);
    expect(
      ceilingStopsJudging(running, null, {
        spent: usd(56.99),
        ceiling: usd(57),
      }),
    ).toBe(false);
    expect(ceilingStopsJudging({ current: 'finished' }, null, null)).toBe(
      false,
    );
  });
});

describe('judgingAtCeilingOf', () => {
  it('judges below the ceiling; at it, a calibration that pauses holds the judging, and any other replay stops it', () => {
    const at = (current: 'running' | 'ceiling-reached', holds: boolean) =>
      judgingAtCeilingOf({ current, holdsJudgingAtCeiling: holds }, null, null);

    expect(at('running', true)).toBe('judges');
    expect(at('running', false)).toBe('judges');
    expect(at('ceiling-reached', true)).toBe('holds');
    expect(at('ceiling-reached', false)).toBe('stops');
  });
});
