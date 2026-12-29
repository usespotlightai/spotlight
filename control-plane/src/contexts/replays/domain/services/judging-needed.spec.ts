import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { aSet, BY, NOW, replayFor } from '@replays/domain/replays.fake-spec';
import {
  comparisonLeftBy,
  leftByItsSearch,
  readByItsReplayAlone,
} from '@replays/domain/services/judging-needed';
import {
  claimAttemptsOf,
  FIRST_JUDGING,
  type JudgingAttempt,
  OWN_WORK_ATTEMPT,
  PROPOSAL_ATTEMPTS,
  SECOND_JUDGING,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const CLAIM_MARKS = claimAttemptsOf(TWO_CLAIM_MARKS);
const READ_BY_OTHERS_TOO: readonly JudgingAttempt[] = [
  SECOND_JUDGING,
  ...PROPOSAL_ATTEMPTS,
  OWN_WORK_ATTEMPT,
];

describe('who reads a judging', () => {
  it('is its replay alone for the first judging and the marks of the pattern claim, and others too for a second judging, a proposal’s marks and own work', () => {
    for (const attempt of [FIRST_JUDGING, ...CLAIM_MARKS]) {
      expect(readByItsReplayAlone(attempt)).toBe(true);
    }
    for (const attempt of READ_BY_OTHERS_TOO) {
      expect(readByItsReplayAlone(attempt)).toBe(false);
    }
  });
});

describe('a side-by-side verdict', () => {
  it('is left once its search is wanted no more, as only the config pull request of that search shows it', () => {
    expect(comparisonLeftBy({ wantedNoMore: true })).toBe(true);
    expect(comparisonLeftBy({ wantedNoMore: false })).toBe(false);
    expect(comparisonLeftBy(null)).toBe(false);
  });
});

describe('a replay its search left', () => {
  const wanted = { wantedNoMore: false };
  const unwanted = { wantedNoMore: true };
  const running = replayFor(aSet(10), 'replay_1', 'searched', null);
  const cut = running.stop(NOW, BY, 'search-ended');
  const atItsCeiling = (replay: Replay) =>
    replay.spentSoFarAt(Money.of(100, 'USD'), Money.of(1, 'USD'), NOW);

  it('is one the search cut short, or one at its ceiling, while the search is wanted no more', () => {
    const repeated = replayFor(
      aSet(10),
      'replay_1',
      'searched',
      null,
      false,
      2,
    );

    for (const replay of [cut, atItsCeiling(running), atItsCeiling(repeated)]) {
      expect(leftByItsSearch(replay, unwanted, FIRST_JUDGING)).toBe(true);
      expect(leftByItsSearch(replay, wanted, FIRST_JUDGING)).toBe(false);
      expect(leftByItsSearch(replay, null, FIRST_JUDGING)).toBe(false);
    }
  });

  it('is none that goes on or that a person stopped', () => {
    expect(leftByItsSearch(running, unwanted, FIRST_JUDGING)).toBe(false);
    expect(
      leftByItsSearch(
        running.stop(NOW, BY, 'requested'),
        unwanted,
        FIRST_JUDGING,
      ),
    ).toBe(false);
  });

  it('at its ceiling that stands as the calibration of the station, is left for the marks of the pattern claim alone, which no calibration reads', () => {
    const seed = atItsCeiling(
      replayFor(aSet(10), 'replay_1', 'live', null, true, 2),
    );

    expect(seed.current).toBe('ceiling-reached');
    expect(leftByItsSearch(seed, unwanted, FIRST_JUDGING)).toBe(false);
    for (const attempt of CLAIM_MARKS) {
      expect(leftByItsSearch(seed, unwanted, attempt)).toBe(true);
      expect(leftByItsSearch(seed, wanted, attempt)).toBe(false);
    }
  });
});
