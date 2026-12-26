import {
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { UnreadJson } from '@platform/http/unread-json';
import { describe, expect, it } from 'vitest';

const unread = (text: string, charset = 'utf-8') =>
  new UnreadJson(
    Buffer.from(text, charset === 'utf-8' ? 'utf8' : 'utf16le'),
    charset,
  );

describe('JSON that is not read yet', () => {
  it.each([
    ['{"a":"é 🚀"}', { a: 'é 🚀' }],
    [' [1]', [1]],
    ['\uFEFF{"a":1}', { a: 1 }],
    ['', {}],
  ])('reads %j', (text, value) => {
    expect(unread(text).read()).toEqual(value);
    expect(unread(text, 'utf-16le').read()).toEqual(value);
  });

  it('reads once', () => {
    const json = unread('{"a":1}');

    expect(json.read()).toBe(json.read());
  });

  it.each(['{', '5', 'null', '"text"', 'true'])('refuses %s', (text) => {
    expect(() => unread(text).read()).toThrow(BadRequestException);
  });

  it.each(['latin1', 'utf-7', 'utf-nothing'])(
    'refuses the charset %s',
    (charset) => {
      expect(() => {
        UnreadJson.canRead(charset);
      }).toThrow(UnsupportedMediaTypeException);
    },
  );

  it.each(['utf-8', 'utf-16le'])(
    'counts its values without reading it, in %s',
    (charset) => {
      const json = unread('{not json, 1, 2, 3', charset);

      expect(json.hasMoreValuesThan(3)).toBe(true);
      expect(json.hasMoreValuesThan(9)).toBe(false);
    },
  );

  it('does not take half a character for the end of a text', () => {
    const json = unread('{"a":"\u2200,,,,"}', 'utf-16le');

    expect(json.hasMoreValuesThan(2)).toBe(false);
  });
});
