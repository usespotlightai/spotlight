import { committedSinceStart } from '@work/domain/services/committed-since-start';
import { describe, expect, it } from 'vitest';

describe('committedSinceStart', () => {
  it('is false where every checkout ended on the commit it began on, as a review that only read its branch', () => {
    expect(
      committedSinceStart(
        [
          { path: 'api', commit: 'aaa' },
          { path: 'web', commit: 'bbb' },
        ],
        [
          { path: 'web', commit: 'bbb' },
          { path: 'api', commit: 'aaa' },
        ],
      ),
    ).toBe(false);
  });

  it('is true where a checkout ended on another commit', () => {
    expect(
      committedSinceStart(
        [
          { path: 'api', commit: 'aaa' },
          { path: 'web', commit: 'bbb' },
        ],
        [{ path: 'api', commit: 'ccc' }],
      ),
    ).toBe(true);
  });

  it('is unknown where the run reported no start, or no end for a checkout it began', () => {
    expect(committedSinceStart(null, [{ path: 'api', commit: 'aaa' }])).toBe(
      null,
    );
    expect(committedSinceStart([], [])).toBe(null);
    expect(committedSinceStart([{ path: 'api', commit: 'aaa' }], [])).toBe(
      null,
    );
  });
});
