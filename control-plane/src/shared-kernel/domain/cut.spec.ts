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
