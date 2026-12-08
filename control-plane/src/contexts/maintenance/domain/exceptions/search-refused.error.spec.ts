import { SearchRefusedError } from '@maintenance/domain/exceptions/search-refused.error';
import { describe, expect, it } from 'vitest';

describe('SearchRefusedError', () => {
  it('says the search cannot start, not that the pattern cannot be filed (R10-8)', () => {
    expect(
      new SearchRefusedError('The search ceiling is too low.').message,
    ).toBe('The station search cannot start: The search ceiling is too low.');
    expect(new SearchRefusedError('no station to search').message).toBe(
      'The station search cannot start: no station to search.',
    );
  });
});
