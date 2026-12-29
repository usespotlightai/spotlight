import {
  isCountedInMonth,
  type JudgedReplay,
  monthJudgingOf,
} from '@replays/domain/services/month-judging';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const CALIBRATION: JudgedReplay = {
  searchId: null,
  liveCandidate: true,
  baseline: false,
};

const BASELINE: JudgedReplay = { ...CALIBRATION, baseline: true };

const counted = (replay: JudgedReplay): readonly boolean[] =>
  ([1, 2, null] as const).map((judging) => isCountedInMonth(replay, judging));

describe('month judging', () => {
  it('counts every judging of a calibration outside a search', () => {
    expect(monthJudgingOf(CALIBRATION)).toBe('every');
    expect(counted(CALIBRATION)).toEqual([true, true, true]);
  });

  it('counts only the second judgings of a check’s baseline, as it held them', () => {
    expect(monthJudgingOf(BASELINE)).toBe('second');
    expect(counted(BASELINE)).toEqual([false, true, false]);
  });

  it('leaves out a search’s replays and a check’s replay of its candidate', () => {
    const searched = { ...CALIBRATION, searchId: SearchId.of('search_1') };
    const candidate = { ...CALIBRATION, liveCandidate: false };

    for (const each of [searched, candidate]) {
      expect(monthJudgingOf(each)).toBe('none');
      expect(counted(each)).toEqual([false, false, false]);
    }
  });
});
