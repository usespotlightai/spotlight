import { hasMoreValuesThan } from '@platform/json/json-values';
import { describe, expect, it } from 'vitest';

const valuesIn = (value: unknown): number =>
  typeof value === 'object' && value !== null
    ? Object.values(value).reduce<number>(
        (sum, each) => sum + valuesIn(each),
        1,
      )
    : 1;

describe('telling from its bytes that a JSON text has too many values', () => {
  it.each([
    ['objects in a list', `[${'{},'.repeat(10)}{}]`],
    ['numbers in a list', `[${'1,'.repeat(10)}1]`],
    ['members of an object', `{${'"a":1,'.repeat(10)}"b":1}`],
    ['lists in lists', '['.repeat(11) + ']'.repeat(11)],
    ['a text that ends in a backslash', `["\\\\",${'1,'.repeat(9)}1]`],
  ])('counts %s', (_what, json) => {
    expect(hasMoreValuesThan(Buffer.from(json), 10)).toBe(true);
  });

  it.each([
    '{}',
    '5',
    '',
    `{"a":"${',[{'.repeat(50)}"}`,
    `{"a":"\\"${',[{'.repeat(50)}"}`,
    `{"a":"\\\\\\"${',[{'.repeat(50)}\\\\"}`,
    '[1,2,3,4,5,6,7,8,9]',
  ])('lets %s through', (json) => {
    expect(hasMoreValuesThan(Buffer.from(json), 10)).toBe(false);
  });

  it('never says so of a text that has no more', () => {
    for (const value of [
      [],
      [[], {}, [[]]],
      { a: [1, { b: ',' }], c: '[' },
      [[1, 2], [3, 4], { d: null }],
    ]) {
      expect(
        hasMoreValuesThan(Buffer.from(JSON.stringify(value)), valuesIn(value)),
      ).toBe(false);
    }
  });
});
