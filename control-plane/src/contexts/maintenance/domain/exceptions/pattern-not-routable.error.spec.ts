import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { describe, expect, it } from 'vitest';

describe('PatternNotRoutableError', () => {
  it('ends with one stop, whether the reason ends with its own or not', () => {
    expect(
      new PatternNotRoutableError('The station is no longer on the line.')
        .message,
    ).toBe(
      'The pattern cannot be filed: The station is no longer on the line.',
    );
    expect(new PatternNotRoutableError('no station to search').message).toBe(
      'The pattern cannot be filed: no station to search.',
    );
  });
});
