import { firstRunsOf } from '@replays/domain/services/first-runs';
import { describe, expect, it } from 'vitest';

describe('firstRunsOf', () => {
  it('keeps the runs numbered first at their station, and no run whose number is unknown (DOP-60)', () => {
    expect(
      firstRunsOf(
        new Map([
          ['first', 1],
          ['sent_back', 2],
          ['rebased', 4],
        ]),
      ),
    ).toEqual(new Set(['first']));
  });
});
