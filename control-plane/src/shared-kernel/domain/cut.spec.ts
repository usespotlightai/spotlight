import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { cut, startOf } from '@shared-kernel/domain/cut';
import { describe, expect, it } from 'vitest';

describe('startOf', () => {
  it('keeps a text that fits, and the start of a longer one', () => {
    expect(startOf('abc', 3)).toBe('abc');
    expect(startOf('abcd', 3)).toBe('abc');
    expect(startOf('abc', 0)).toBe('');
  });

  it('leaves an emoji on the border out', () => {
    expect(startOf('ab😀', 3)).toBe('ab');
    expect(startOf('ab😀', 4)).toBe('ab😀');
    expect(startOf('ab😀c', 4)).toBe('ab😀');
    expect(startOf('😀', 1)).toBe('');
  });

  it('leaves out what is read as one character and does not fit', () => {
    const family = '👨‍👩‍👧‍👦';

    expect(startOf(`ab${family}`, 2 + family.length - 1)).toBe('ab');
    expect(startOf(`ab${family}c`, 2 + family.length)).toBe(`ab${family}`);
    expect(startOf('cafe\u0301s', 4)).toBe('caf');
    expect(startOf('cafe\u0301s', 5)).toBe('cafe\u0301');
    expect(startOf('🇨🇭🇫🇷', 6)).toBe('🇨🇭');
  });

  it('breaks one that is longer than the text may be, so the start is never empty', () => {
    expect(startOf('👨‍👩‍👧‍👦', 5)).toBe('👨‍👩');
    expect(startOf(`e${'\u0301'.repeat(50)}`, 10)).toHaveLength(10);
  });

  it('loses at most 64 units to a character that does not fit', () => {
    const marks = '\u0301'.repeat(3000);

    expect(startOf(`Error: e${marks}`, 1000)).toHaveLength(1000);
    expect(startOf(`Error: e${marks}`, 7 + 64)).toBe('Error: ');
    expect(startOf(`Error: e${marks}`, 7 + 65)).toHaveLength(72);
    expect(startOf(`Error: ${'😀\u200d'.repeat(400)}`, 7 + 100)).toHaveLength(
      7 + 100 - 1,
    );
  });

  it('cuts within a run of a million family emojis without holding everything else up', () => {
    const families = '👨‍👩‍👧‍👦'.repeat(100_000);

    expect(cpuMsOf(() => startOf(families, 1_000_005))).toBeLessThan(
      LINEAR_WITHIN_MS,
    );
  });
});

describe('cut', () => {
  it('leaves an emoji on the border out, and the punctuation before it', () => {
    expect(cut('abcd😀efgh', 7)).toBe('abcd …');
    expect(cut('abcd😀efgh', 8)).toBe('abcd😀 …');
    expect(cut('abc,😀efgh', 7)).toBe('abc …');
  });

  it('cuts a text of 200,000 spaces without holding everything else up', () => {
    const spaced = `a${' '.repeat(200_000)}bcdefgh`;

    expect(cpuMsOf(() => cut(spaced, 200_004))).toBeLessThan(LINEAR_WITHIN_MS);
    expect(cut(spaced, 200_003)).toBe('a …');
  });
});
