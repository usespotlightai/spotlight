import {
  runShareOf,
  WHOLE_RUN,
} from '@replays/domain/services/model-price-share';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import { describe, expect, it } from 'vitest';

const model = (was: string | null, now: string | null): StationChange => ({
  part: 'model',
  name: null,
  kind: 'changed',
  was,
  now,
});

describe('what a run of a candidate costs beside a live config’s run', () => {
  it('takes the share of the price of a cheaper Claude model, by alias or full name', () => {
    expect(runShareOf([model('opus', 'claude-haiku-4-5')])).toEqual({
      parts: 100,
      of: 500,
    });
    expect(runShareOf([model('claude-opus-4-5', 'sonnet')])).toEqual({
      parts: 300,
      of: 500,
    });
  });

  it('keeps a whole run for a dearer or unknown model, or no model change', () => {
    expect(runShareOf([model('haiku', 'opus')])).toEqual(WHOLE_RUN);
    expect(runShareOf([model('opus', 'gpt-5')])).toEqual(WHOLE_RUN);
    expect(runShareOf([model(null, 'haiku')])).toEqual(WHOLE_RUN);
    expect(
      runShareOf([{ ...model('high', null), part: 'effort', kind: 'removed' }]),
    ).toEqual(WHOLE_RUN);
  });
});
