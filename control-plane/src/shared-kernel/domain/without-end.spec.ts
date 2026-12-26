import {
  withoutEnding,
  withoutTrailing,
} from '@shared-kernel/domain/without-end';
import { describe, expect, it } from 'vitest';

describe('a text without its end', () => {
  it('loses the characters that stand there, and none before', () => {
    expect(withoutTrailing('a. b . .', /[\s.]/)).toBe('a. b');
    expect(withoutTrailing('. .', /[\s.]/)).toBe('');
    expect(withoutTrailing('', /[\s.]/)).toBe('');
  });

  it('loses an ending however often it stands there', () => {
    expect(withoutEnding('api.git.git', '.git')).toBe('api');
    expect(withoutEnding('api.github', '.git')).toBe('api.github');
    expect(withoutEnding('.git', '.git')).toBe('');
    expect(withoutEnding('api', '')).toBe('api');
  });

  it('takes no longer for a long text of such characters before the end', () => {
    const started = performance.now();

    expect(withoutTrailing(`${'. '.repeat(200_000)}x`, /[\s.]/)).toMatch(/x$/);
    expect(withoutEnding(`${'.git'.repeat(100_000)}x`, '.git')).toMatch(/x$/);

    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
