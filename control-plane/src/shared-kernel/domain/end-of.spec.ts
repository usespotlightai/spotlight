import { endOf } from '@shared-kernel/domain/end-of';
import { describe, expect, it } from 'vitest';

describe('the end of a text', () => {
  it.each([
    ['abc', 5, 'abc'],
    ['abc', 2, 'bc'],
    ['abc', 0, ''],
    ['a🚀b', 2, 'b'],
    ['a🚀b', 3, '🚀b'],
    ['🚀', 2, '🚀'],
  ])('of %j within %i is %j', (text, most, end) => {
    expect(endOf(text, most)).toBe(end);
  });
});
