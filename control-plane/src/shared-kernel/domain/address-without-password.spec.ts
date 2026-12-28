import {
  passwordsIn,
  withoutPasswords,
} from '@shared-kernel/domain/address-without-password';
import { describe, expect, it } from 'vitest';

describe('withoutPasswords', () => {
  it.each([
    [
      'https://user:pass@a.example.com/x?y=1#z',
      'https://a.example.com/x?y=1#z',
    ],
    ['https://token@a.example.com', 'https://a.example.com'],
    ['https://user:p@ss@a.example.com/', 'https://a.example.com/'],
    [
      'no https://u:p@a.b/ and http://v:q@c.d',
      'no https://a.b/ and http://c.d',
    ],
  ])('shows %s as %s', (text, shown) => {
    expect(withoutPasswords(text)).toBe(shown);
  });

  it.each([
    'https://a.example.com/@me',
    'https://a.example.com?to=a@b.c',
    'a@b.c',
  ])('leaves %s as it is', (text) => {
    expect(withoutPasswords(text)).toBe(text);
  });
});

describe('passwordsIn', () => {
  it('finds a password as it is written, as it is read and as a request carries it', () => {
    expect(passwordsIn('https://me:p%40ssword@a.example.com/')).toEqual([
      'p%40ssword',
      'p@ssword',
      btoa('me:p@ssword'),
    ]);
  });

  it('finds a token in the place of the user', () => {
    expect(passwordsIn('https://token_1234@a.example.com/')).toContain(
      'token_1234',
    );
  });

  it('finds none where there is none, or one so short that it would take words out', () => {
    expect(passwordsIn('https://a.example.com/')).toEqual([]);
    expect(passwordsIn('no address')).toEqual([]);
    expect(passwordsIn('https://u:deny@a.example.com/')).toEqual([
      btoa('u:deny'),
    ]);
  });
});
