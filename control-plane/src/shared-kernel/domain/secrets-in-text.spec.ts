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
      String.raw`\u0061\u002Fb\u002bc=\"\u0064\u0022`,
      String.raw`\\u0061/b+c=\\\"d\\\"`,
    ]) {
      expect(redact(`<${spelled}>`)).toBe('<[secret]>');
    }
  });

  it('leaves any other text as it is', () => {
    expect(redact('a b')).toBe('a b');
    expect(redacting([])('a/b')).toBe('a/b');
  });

  it('takes out a secret that holds what an address or JSON escapes', () => {
    const odd = redacting([String.raw`a%25b\c`, 'd e']);

    expect(odd(String.raw`a%25b\c`)).toBe('[secret]');
    expect(odd(encodeURIComponent(String.raw`a%25b\c`))).toBe('[secret]');
    expect(odd(JSON.stringify(String.raw`a%25b\c`))).toBe('"[secret]"');
    expect(odd('d+e d%20e')).toBe('[secret] [secret]');
  });

  it('drops the start of a secret at the end of a text that was cut', () => {
    const cut = redacting(['callback_token']);

    for (const end of ['callback_toke', 'c', String.raw`c\u00`, 'callb%6']) {
      expect(cut(`no ${end}`, { isCut: true })).toBe('no ');
      expect(cut(`no ${end}`)).toBe(`no ${end}`);
    }
    expect(cut('callback_token callback', { isCut: true })).toBe('[secret] ');
  });

  it('is quick over a long text that looks like the start of a secret', () => {
    const started = performance.now();

    redacting(['a'.repeat(40), `${'\\"'.repeat(20)}x`])('\\'.repeat(1_000_000));

    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('looks into lists, objects and the names of fields', () => {
    expect(redactedIn(redact, { 'a/b': ['x a/b', 1, null] })).toEqual({
      '[secret]': ['x [secret]', 1, null],
    });
  });
});
