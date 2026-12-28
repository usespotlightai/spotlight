import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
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

  it.each([
    'callback%5Ftoken',
    '%2563allback_token',
    String.raw`callback\u00255ftoken`,
    'callback%5Cu005ftoken',
    String.raw`\\\\\\\\u0063allback_token`,
  ])('takes out %s, with an escape inside another', (spelled) => {
    expect(redacting(['callback_token'])(`<${spelled}>`)).toBe('<[secret]>');
  });

  it.each([
    ['100%', String.raw`call\u0062ack_token`],
    ['100%', String.raw`ab12cd34\/x9`],
    ['100%', String.raw`62cd34ef\/x9`],
    ['100%', 'call%62ack_token'],
    [String.raw`\n`, 'callback%5Ftoken'],
  ])('takes out what follows %s: %s', (before, spelled) => {
    const redact = redacting(['callback_token', 'ab12cd34/x9', '62cd34ef/x9']);

    expect(redact(`${before}${spelled}.`)).toBe(`${before}[secret].`);
  });

  it('undoes escapes in escapes five times, and no more', () => {
    const redact = redacting(['callback_token']);
    const escaped = (times: number) =>
      `%${'25'.repeat(times - 1)}63allback_token`;

    expect(redact(escaped(5))).toBe('[secret]');
    expect(redact(escaped(6))).toBe(escaped(6));
  });

  it('takes out a secret with a line or page end in it', () => {
    const redact = redacting(['page\f1\r\n\t\b.']);

    expect(redact(JSON.stringify('<page\f1\r\n\t\b.>'))).toBe('"<[secret]>"');
  });

  it('drops the longest start of any secret at the end of a text that was cut', () => {
    for (const secrets of [
      ['callback_token', 'x-callback', 'back_token'],
      ['back_token', 'x-callback', 'callback_token'],
    ]) {
      expect(redacting(secrets)('no x-callback', { isCut: true })).toBe(
        'no [secret]',
      );
      expect(redacting(secrets)('no x-call', { isCut: true })).toBe('no ');
      expect(redacting(secrets)('no callback', { isCut: true })).toBe('no ');
    }
  });

  it.each([
    [String.raw`{"a":"\uabcd1234 b"}`, 'abcd1234'],
    [String.raw`{"a":"\u00abcdef12 b"}`, 'abcdef12'],
    [String.raw`{"a":"\u0061bcdef12 b"}`, '61bcdef12'],
    [String.raw`{"a":"password\\"}`, 'password\\'],
    [String.raw`{"a":"password\" b"}`, 'password\\'],
    [String.raw`{"a":"password\u0062 b"}`, String.raw`password\u00`],
  ])('leaves valid JSON of %s without %s', (text, secret) => {
    const left = redacting([secret])(text);

    expect(JSON.parse(left)).toEqual({
      a: expect.stringContaining('[secret]') as unknown,
    });
  });

  it('leaves valid JSON behind backslashes', () => {
    const plain = redacting(['nabc_token', String.raw`tail\token\\`]);

    for (const value of [
      '\nabc_token nabc_token',
      String.raw`\nabc_token \\nabc_token`,
      String.raw`"tail\token\\"`,
    ]) {
      const left = plain(JSON.stringify({ value }));

      expect(JSON.parse(left)).toEqual({
        value: expect.stringContaining('[secret]') as unknown,
      });
      expect(left).not.toContain('abc_token');
      expect(left).not.toContain('tail');
    }
  });

  it('takes out a secret with letters beyond the first plane', () => {
    const odd = redacting(['pä🔑word']);

    for (const spelled of [
      'pä🔑word',
      encodeURIComponent('pä🔑word'),
      String.raw`p\u00e4\ud83d\uDD11word`,
      Buffer.from('pä🔑word').toString('latin1'),
    ]) {
      expect(odd(`<${spelled}>`)).toBe('<[secret]>');
    }
  });

  it('puts one mark for secrets that overlap, and one for each that does not', () => {
    const both = redacting(['Bearer token_1', 'token_1', '1abc']);

    expect(both('Bearer token_1abc, token_1token_1')).toBe(
      '[secret], [secret][secret]',
    );
  });

  it('finds a secret that repeats itself wherever it stands', () => {
    const words = (length: number): readonly string[] =>
      Array.from({ length: 2 ** length }, (_each, at) =>
        at
          .toString(2)
          .padStart(length, '0')
          .replaceAll('0', 'a')
          .replaceAll('1', 'b'),
      );
    const secrets = [1, 2, 3, 4, 5].flatMap(words);
    const texts = [6, 9].flatMap(words);
    const wrong: string[] = [];

    for (const secret of secrets) {
      const redact = redacting([secret]);

      for (const text of texts) {
        const letters = [...text];
        const starts = letters.flatMap((_each, at) =>
          text.startsWith(secret, at) ? [at] : [],
        );
        const left = letters
          .filter(
            (_each, at) =>
              !starts.some(
                (start) => at >= start && at < start + secret.length,
              ),
          )
          .join('');
        const begun = letters.findIndex((_each, at) =>
          secret.startsWith(text.slice(at)),
        );

        if (redact(text).replaceAll('[secret]', '') !== left) {
          wrong.push(`${secret} in ${text}`);
        }

        if (
          starts.length === 0 &&
          redact(text, { isCut: true }) !==
            (begun === -1 ? text : text.slice(0, begun))
        ) {
          wrong.push(`${secret} at the end of ${text}`);
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  describe('in time that grows with the text alone', () => {
    const MB = 1024 * 1024;
    const long = (unit: string): string =>
      unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
    const inPercents = (text: string): string =>
      [...text].map((each) => `%${each.charCodeAt(0).toString(16)}`).join('');
    const jwt = 'eyJhbGciOiJSUzI1NiJ9'.repeat(45);
    const redact = redacting([
      `${'a'.repeat(1_500)}b`,
      `b${'a'.repeat(1_500)}`,
      `${'a'.repeat(200)}%b`,
      `${'\\'.repeat(1_500)}b`,
      `${'%'.repeat(1_500)}b`,
      jwt,
      `Bearer ${jwt}`,
    ]);

    it.each([
      ['%', long('%')],
      ['%61', long('%61')],
      ['a backslash', long('\\')],
      [String.raw`\u0061`, long(String.raw`\u0061`)],
      ['a', long('a')],
      ['one letter too few', long(jwt.slice(0, -1))],
      ['the same in percents', long(inPercents(jwt.slice(0, -1)))],
      ['escapes in escapes', long('%2525252525')],
      ['backslashes in backslashes', long(`${'\\'.repeat(16)}u0061`)],
    ])('reads 1 MB of %s', (_name, text) => {
      expect(cpuMsOf(() => redact(text, { isCut: true }))).toBeLessThan(
        LINEAR_WITHIN_MS,
      );
    });
  });

  it('looks into lists, objects and the names of fields', () => {
    expect(redactedIn(redact, { 'a/b': ['x a/b', 1, null] })).toEqual({
      '[secret]': ['x [secret]', 1, null],
    });
  });
});
