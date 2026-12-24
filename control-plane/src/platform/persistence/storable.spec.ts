import { storableJson, storableText } from '@platform/persistence/storable';
import { describe, expect, it } from 'vitest';

const NUL = String.fromCharCode(0);
const HIGH = '🚀'.slice(0, 1);
const LOW = '🚀'.slice(1);

describe('a text Postgres stores', () => {
  it('has each NUL replaced, and all else kept', () => {
    expect(storableText(`${NUL}a${NUL}b`)).toBe('\uFFFDa\uFFFDb');
    expect(storableText('a \\u0000 🚀\n')).toBe('a \\u0000 🚀\n');
  });
});

describe('a JSON value Postgres stores', () => {
  it('has each NUL and each half of an emoji replaced, in keys as in values', () => {
    expect(
      JSON.parse(
        storableJson({ [`k${NUL}`]: [`a${NUL}`, `b${HIGH}`, `${LOW}c`] }),
      ),
    ).toEqual({ 'k\uFFFD': ['a\uFFFD', 'b\uFFFD', '\uFFFDc'] });
  });

  it.each([
    'a written \\u0000 and \\ud83d',
    `a backslash before a code \\\\u0000`,
    'a whole 🚀',
    'other controls \u0001 \u001f \b \t \n "quoted"',
    'the last code before the halves \ud7ff and the first after \ue000',
  ])('keeps %j', (text) => {
    expect(JSON.parse(storableJson({ text }))).toEqual({ text });
  });

  it.each([1, 2, 3])('replaces a NUL behind %i backslashes', (count) => {
    const before = '\\'.repeat(count);

    expect(JSON.parse(storableJson(`${before}${NUL}${NUL}`))).toBe(
      `${before}\uFFFD\uFFFD`,
    );
    expect(JSON.parse(storableJson(`${before}u0000`))).toBe(`${before}u0000`);
  });

  it('keeps null, numbers and texts at the top', () => {
    expect([null, 1.5, 'a'].map((each) => storableJson(each))).toEqual([
      'null',
      '1.5',
      '"a"',
    ]);
  });
});
