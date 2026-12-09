import {
  aReplay,
  aSearch,
  BY,
  candidateOf,
  measuresOf,
  NOW,
  runIds,
  searchRunIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationSpentSoFar,
  lastEndedCalibrationOf,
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

describe('lastEndedCalibrationOf (F10)', () => {
  const DAY_MS = 24 * 60 * 60 * 1_000;
  const endedOn = (id: string, at: Date) =>
    aReplay({
      id,
      candidate: candidateOf('live'),
      repeats: 2,
      calibration: true,
      ceiling: 6,
    }).stop(at, BY, 'search-ended');

  it('picks the newest calibration that ended within the week', () => {
    const older = endedOn('replay_older', NOW);
    const newer = endedOn('replay_newer', new Date(NOW.getTime() + DAY_MS));
    const at = new Date(NOW.getTime() + 2 * DAY_MS);

    expect(lastEndedCalibrationOf([older, newer], at)?.id.value).toBe(
      'replay_newer',
    );
    expect(
      lastEndedCalibrationOf([older], new Date(NOW.getTime() + 8 * DAY_MS)),
    ).toBeNull();
  });

  it('passes over a calibration still running', () => {
    const running = aReplay({
      candidate: candidateOf('live'),
      repeats: 2,
      calibration: true,
      ceiling: 6,
    });

    expect(lastEndedCalibrationOf([running], NOW)).toBeNull();
  });
});
