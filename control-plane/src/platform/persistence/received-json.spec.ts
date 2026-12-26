import { isDeeperThan } from '@platform/persistence/received-json';
import { describe, expect, it } from 'vitest';

describe('how deep a value is', () => {
  it.each([
    ['a number', 1, 0],
    ['nothing', null, 0],
    ['nothing sent', undefined, 0],
    ['an empty list', [], 1],
    ['an object', { a: 1 }, 1],
    ['the deepest of several', [1, [], { a: [2] }, []], 3],
  ])('counts the levels of %s', (_what, value, levels) => {
    expect(isDeeperThan(value, levels)).toBe(false);
    expect(levels > 0 && isDeeperThan(value, levels - 1)).toBe(levels > 0);
  });
});
