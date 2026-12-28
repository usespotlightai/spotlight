import { redactedIn, redacting } from '@shared-kernel/domain/secrets-in-text';
import { describe, expect, it } from 'vitest';

describe('redacting', () => {
  const redact = redacting(['a/b+c="d"', 'a/b']);

  it('takes out a secret however it is spelled', () => {
    for (const spelled of [
      'a/b+c="d"',
      'a/b+c=\\"d\\"',
      'a\\/b+c=\\"d\\"',
      'a%2Fb%2Bc%3D%22d%22',
      'a%2fb%2bc%3d%22d%22',
    ]) {
      expect(redact(`<${spelled}>`)).toBe('<[secret]>');
    }
  });

  it('leaves any other text as it is', () => {
    expect(redact('a b')).toBe('a b');
    expect(redacting([])('a/b')).toBe('a/b');
  });

  it('looks into lists, objects and the names of fields', () => {
    expect(redactedIn(redact, { 'a/b': ['x a/b', 1, null] })).toEqual({
      '[secret]': ['x [secret]', 1, null],
    });
  });
});
