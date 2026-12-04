import { describe, expect, it } from 'vitest';

import { desktopSignedInLink, pageInApp } from '@/lib/desktop-sign-in';

describe('pageInApp', () => {
  it('keeps a page of the app', () => {
    expect(pageInApp('/invites/tok?x=1')).toBe('/invites/tok?x=1');
  });

  it.each([
    'https://evil.example.com',
    '//evil.example.com',
    '/\\evil.example.com',
    'invites/tok',
    null,
  ])('goes back to the start instead of %s', (next) => {
    expect(pageInApp(next)).toBe('/');
  });
});

describe('desktopSignedInLink', () => {
  it('hands the code to the desktop app', () => {
    expect(desktopSignedInLink('a+b')).toBe('spotlight://signed-in?code=a%2Bb');
  });
});
