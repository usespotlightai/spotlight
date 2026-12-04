import { createHash } from 'node:crypto';

import type { BetterAuthPlugin } from 'better-auth';
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { constantTimeEqual, generateRandomString } from 'better-auth/crypto';
import * as z from 'zod';

const CODE_EXPIRES_IN_MS = 2 * 60 * 1000;

const PKCE_KEY = /^[A-Za-z0-9_-]{43,128}$/;

const sha256 = (value: string): string =>
  createHash('sha256').update(value).digest('base64url');

const identifierOf = (code: string): string =>
  `desktop-sign-in:${sha256(code)}`;

const crossSite = (request: Request): boolean =>
  request.headers.get('sec-fetch-site') === 'cross-site';

const grantSchema = z.object({ userId: z.string(), challenge: z.string() });

const grantIn = (value: string): z.infer<typeof grantSchema> | undefined => {
  try {
    return grantSchema.safeParse(JSON.parse(value)).data;
  } catch {
    return undefined;
  }
};

const desktopSignInPlugin = () =>
  ({
    id: 'desktop-sign-in',
    endpoints: {
      createDesktopSignInCode: createAuthEndpoint(
        '/desktop/code',
        {
          method: 'POST',
          body: z.object({ challenge: z.string().regex(PKCE_KEY) }),
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const code = generateRandomString(32);

          await ctx.context.internalAdapter.createVerificationValue({
            identifier: identifierOf(code),
            value: JSON.stringify({
              userId: ctx.context.session.user.id,
              challenge: ctx.body.challenge,
            }),
            expiresAt: new Date(Date.now() + CODE_EXPIRES_IN_MS),
          });

          return ctx.json({ code });
        },
      ),
      createDesktopSession: createAuthEndpoint(
        '/desktop/session',
        {
          method: 'POST',
          body: z.object({
            code: z.string().min(1),
            verifier: z.string().regex(PKCE_KEY),
          }),
        },
        async (ctx) => {
          if (ctx.request && crossSite(ctx.request)) {
            throw ctx.error('FORBIDDEN', {
              message: 'Only the Spotlight app can redeem a sign-in code.',
            });
          }

          const stored =
            await ctx.context.internalAdapter.consumeVerificationValue(
              identifierOf(ctx.body.code),
            );
          const grant =
            stored && stored.expiresAt > new Date()
              ? grantIn(stored.value)
              : undefined;

          if (!grant) {
            throw ctx.error('BAD_REQUEST', {
              message: 'The sign-in code has expired. Please log in again.',
            });
          }

          if (!constantTimeEqual(sha256(ctx.body.verifier), grant.challenge)) {
            throw ctx.error('BAD_REQUEST', {
              message:
                'The sign-in code was made for another app. Please log in again from the Spotlight app.',
            });
          }

          const user = await ctx.context.internalAdapter.findUserById(
            grant.userId,
          );

          if (!user) {
            throw ctx.error('BAD_REQUEST', {
              message: 'The person of this sign-in code no longer exists.',
            });
          }

          const session = await ctx.context.internalAdapter.createSession(
            user.id,
          );
          await setSessionCookie(ctx, { session, user });

          return ctx.json({ signedIn: true });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;

export const desktopSignIn: typeof desktopSignInPlugin = desktopSignInPlugin;
