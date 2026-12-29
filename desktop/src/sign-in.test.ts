import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { BrowserSignIn, pageAfterSignIn, signInFailedPage } from './sign-in';

const ORIGIN = 'https://app.usespotlight.tech';

describe('BrowserSignIn', () => {
  it('sends the browser to the sign-in page with the challenge of a new verifier', () => {
    const signIn = new BrowserSignIn();

    const page = new URL(signIn.start(ORIGIN, '/'));

    expect(page.origin + page.pathname).toBe(`${ORIGIN}/desktop/sign-in`);
    expect(page.searchParams.get('challenge')).toMatch(/^[\w-]{43}$/);
  });

  it('gives back the code with the verifier of the challenge and the page to go back to', () => {
    const signIn = new BrowserSignIn();
    const challenge = new URL(
      signIn.start(ORIGIN, '/invites/tok'),
    ).searchParams.get('challenge');

    const signedIn = signIn.waiting('spotlight://signed-in?code=abc');

    expect(signedIn).toMatchObject({
      code: 'abc',
      callbackURL: '/invites/tok',
    });
    expect(
      createHash('sha256')
        .update(signedIn?.verifier ?? '')
        .digest('base64url'),
    ).toBe(challenge);
  });

  it('gives back nothing when the app did not start a sign-in', () => {
    expect(
      new BrowserSignIn().waiting('spotlight://signed-in?code=abc'),
    ).toBeNull();
  });

  it('stops waiting once the app is signed in', () => {
    const signIn = new BrowserSignIn();
    signIn.start(ORIGIN, '/');

    signIn.finished();

    expect(signIn.waiting('spotlight://signed-in?code=abc')).toBeNull();
  });

  it('keeps waiting after a link with a code that did not sign in', () => {
    const signIn = new BrowserSignIn();
    signIn.start(ORIGIN, '/');

    signIn.waiting('spotlight://signed-in?code=stray');

    expect(signIn.waiting('spotlight://signed-in?code=abc')).toMatchObject({
      code: 'abc',
    });
  });

  it.each([
    'https://evil.example.com',
    '//evil.example.com',
    '/\\evil.example.com',
    'invites/tok',
    `/${'x'.repeat(2048)}`,
  ])('goes back to the start instead of %s', (callbackURL) => {
    const signIn = new BrowserSignIn();
    signIn.start(ORIGIN, callbackURL);

    expect(signIn.waiting('spotlight://signed-in?code=abc')?.callbackURL).toBe(
      '/',
    );
  });

  it('stops waiting for the browser after a while', () => {
    let now = 0;
    const signIn = new BrowserSignIn(() => now);
    signIn.start(ORIGIN, '/');

    now = 16 * 60 * 1000;

    expect(signIn.waiting('spotlight://signed-in?code=abc')).toBeNull();
  });

  it.each([
    'spotlight://open/w/acme',
    'spotlight://signed-in',
    'spotlight://signed-in?code=',
    'https://app.usespotlight.tech/desktop/signed-in?code=abc',
  ])('takes no code from %s', (link) => {
    const signIn = new BrowserSignIn();
    signIn.start(ORIGIN, '/');

    expect(signIn.takes(link)).toBe(false);
    expect(signIn.waiting(link)).toBeNull();
  });
});

describe('pageAfterSignIn', () => {
  it('opens the page where the sign-in started', () => {
    expect(pageAfterSignIn('/invites/tok?x=1', ORIGIN)).toBe(
      `${ORIGIN}/invites/tok?x=1`,
    );
  });

  it.each([
    '//evil.example.com/x',
    'https://evil.example.com',
    '/\\evil.example.com',
  ])('opens the start instead of %s', (callbackURL) => {
    expect(pageAfterSignIn(callbackURL, ORIGIN)).toBe(ORIGIN);
  });
});

describe('signInFailedPage', () => {
  it('says the sign-in did not finish, and keeps where it started', () => {
    expect(signInFailedPage('/invites/tok', ORIGIN)).toBe(
      `${ORIGIN}/desktop/sign-in-failed?next=%2Finvites%2Ftok`,
    );
  });
});
