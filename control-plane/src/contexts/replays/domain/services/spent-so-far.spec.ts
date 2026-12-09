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
  calibrationSpentSoFar,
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

describe('calibrationSpentSoFar', () => {
  it('adds judging to the runs of a calibration outside a search (R10-10)', () => {
    expect(
      calibrationSpentSoFar(seedReplay(), [Money.of(0.25, 'USD')]).amount,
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
