import { patternIdsOfAsks } from '@maintenance/infrastructure/acl/search-outcomes.adapter';
import { describe, expect, it } from 'vitest';

describe('the patterns a station search was asked for', () => {
  it('reads each pattern once from the names the routes ask by, and ignores names a person chose', () => {
    expect(
      patternIdsOfAsks([
        'pattern-5f0c3a9e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',
        'drain-in-order',
        'pattern-5f0c3a9e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',
      ]).map((each) => each.value),
    ).toEqual(['5f0c3a9e-1b2d-4c3e-8f9a-0b1c2d3e4f5a']);
  });
});
