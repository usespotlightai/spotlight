import {
  addressWithoutPassword,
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

describe('addressWithoutPassword', () => {
  it.each([
    'https://me:pass word9@a.example.com/x',
    'https://me:pass\tword9@a.example.com/x',
    'https:me:password9@a.example.com/x',
    'https:/me:password9@a.example.com/x',
    String.raw`https:\\me:password9@a.example.com/x`,
    'https://me@a.example.com/x',
  ])('shows no user and no password of %s', (address) => {
    expect(addressWithoutPassword(address)).toBe('https://a.example.com/x');
  });

  it('shows none of an address inside it either', () => {
    for (const user of ['', 'me:password9@']) {
      expect(
        addressWithoutPassword(
          `https://${user}a.example.com/x?next=https://u:pa55word9@b.example.com/`,
        ),
      ).toBe('https://a.example.com/x?next=https://b.example.com/');
    }
  });

  it('leaves any other address as it is written', () => {
    expect(addressWithoutPassword('https://A.example.com')).toBe(
      'https://A.example.com',
    );
    expect(addressWithoutPassword('no address //me:x@b')).toBe(
      'no address //b',
    );
  });
});

describe('passwordsIn', () => {
  it('finds a password as it is written, as it is read and as a request carries it', () => {
    expect(passwordsIn('https://me:p%40ssword@a.example.com/')).toEqual([
      'https://me:p%40ssword@a.example.com/',
      'https://me:p%40ssword@a.example.com/',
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
      'https://u:deny@a.example.com/',
      'https://u:deny@a.example.com/',
      btoa('u:deny'),
    ]);
  });
});
