import { createHash, randomBytes } from 'node:crypto';

import { SCHEME } from './links';

const WAITS_FOR_MS = 15 * 60 * 1000;

const LONGEST_CALLBACK_URL = 2048;

const SIGN_IN_PATH = '/desktop/sign-in';
const SIGN_IN_FAILED_PATH = '/desktop/sign-in-failed';
export const REDEEM_PATH = '/api/auth/desktop/session';

interface Pending {
  readonly verifier: string;
  readonly callbackURL: string;
  readonly until: number;
}

export interface SignedIn {
  readonly code: string;
  readonly verifier: string;
  readonly callbackURL: string;
}

const codeIn = (link: string): string | null => {
  try {
    const url = new URL(link);

    return url.protocol === `${SCHEME}:` && url.hostname === 'signed-in'
      ? (url.searchParams.get('code') ?? '') || null
      : null;
  } catch {
    return null;
  }
};

const callbackPath = (callbackURL: string): string =>
  callbackURL.startsWith('/') &&
  !callbackURL.startsWith('//') &&
  !callbackURL.includes('\\') &&
  callbackURL.length <= LONGEST_CALLBACK_URL
    ? callbackURL
    : '/';

export const pageAfterSignIn = (
  callbackURL: string,
  origin: string,
): string => {
  try {
    const page = new URL(callbackURL, origin);

    return page.origin === origin ? page.toString() : origin;
  } catch {
    return origin;
  }
};

export const signInFailedPage = (
  callbackURL: string,
  origin: string,
): string => {
  const page = new URL(SIGN_IN_FAILED_PATH, origin);
  page.searchParams.set('next', callbackURL);

  return page.toString();
};

export class BrowserSignIn {
  private pending: Pending | null = null;

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  start(origin: string, callbackURL: string): string {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');

    this.pending = {
      verifier,
      callbackURL: callbackPath(callbackURL),
      until: this.now() + WAITS_FOR_MS,
    };

    const page = new URL(SIGN_IN_PATH, origin);
    page.searchParams.set('challenge', challenge);

    return page.toString();
  }

  takes(link: string): boolean {
    return codeIn(link) !== null;
  }

  waiting(link: string): SignedIn | null {
    const code = codeIn(link);
    const pending = this.pending;

    if (code === null || pending === null || pending.until < this.now()) {
      return null;
    }

    return {
      code,
      verifier: pending.verifier,
      callbackURL: pending.callbackURL,
    };
  }

  finished(): void {
    this.pending = null;
  }
}
