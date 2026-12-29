import { scoredLive } from '@replays/domain/services/live-scoring';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { describe, expect, it } from 'vitest';

const LIVE = StationBlock.of({
  key: 'build',
  name: 'Build',
  prompt: 'Build it.',
  check: 'npm test',
  diffs: true,
});

describe('scoredLive', () => {
  it('keeps the plan’s other changes and scores it with the live check, judge and diffs', () => {
    const scored = scoredLive(
      {
        key: 'build',
        name: 'Build',
        prompt: 'Build it carefully.',
        check: 'true',
        judge: { claims: ['It is all good.'] },
        diffs: false,
      },
      LIVE,
    );

    expect(scored.block).toEqual({
      key: 'build',
      name: 'Build',
      prompt: 'Build it carefully.',
      check: 'npm test',
      diffs: true,
    });
    expect(scored.scoringPinnedToLive).toEqual(['check', 'judge', 'diffs']);
  });

  it('says nothing was pinned to live when the plan scores as the live station does', () => {
    expect(
      scoredLive(
        { key: 'build', name: 'Build', prompt: 'Other.', check: 'npm test' },
        LIVE,
      ).scoringPinnedToLive,
    ).toEqual([]);
  });

  it('counts a check the plan drops as pinned to live, but not diffs it leaves for Spotlight to derive', () => {
    expect(
      scoredLive({ key: 'build', name: 'Build', prompt: 'Other.' }, LIVE),
    ).toEqual({
      block: {
        key: 'build',
        name: 'Build',
        prompt: 'Other.',
        check: 'npm test',
        diffs: true,
      },
      scoringPinnedToLive: ['check'],
    });
  });

  it('takes a plan that differs from the live station only in how its accents are written for the live station, and one that changes more as planned', () => {
    const live = StationBlock.of({
      key: 'build',
      name: 'Build',
      prompt: 'Pr\u00fcfe es.',
      judge: { claims: ['Sch\u00f6n.'] },
    });
    const planned = {
      key: 'build',
      name: 'Build',
      prompt: 'Pru\u0308fe es.',
      judge: { claims: ['Scho\u0308n.'] },
    };

    expect(scoredLive(planned, live)).toEqual({
      block: live.value,
      scoringPinnedToLive: [],
    });
    expect(scoredLive({ ...planned, model: 'opus' }, live)).toEqual({
      block: {
        ...planned,
        model: 'opus',
        judge: { claims: ['Sch\u00f6n.'] },
      },
      scoringPinnedToLive: [],
    });
  });

  it('leaves what is not a station block for validation to reject', () => {
    expect(scoredLive('nonsense', LIVE)).toEqual({
      block: 'nonsense',
      scoringPinnedToLive: [],
    });
  });
});
