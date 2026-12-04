import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { SESSION_READER } from '@identity/application/ports/session-reader.port';
import type { AppAuth } from '@identity/infrastructure/auth/auth';
import { AUTH } from '@identity/infrastructure/auth/auth.constants';
import { BetterAuthSessionReader } from '@identity/infrastructure/auth/better-auth.session-reader';
import { verification } from '@identity/infrastructure/persistence/drizzle/schemas/auth.schema';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { openApp, served } from './support/app';
import { seatTeam } from './support/team';

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');

  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
};

describe('signing in to the desktop app from the browser (e2e)', () => {
  let app: INestApplication;
  let owner: string;
  let unseat: () => Promise<void>;

  const browserSessionOf = async (userId: string) => {
    const context = await app.get<AppAuth>(AUTH).$context;

    return (await context.internalAdapter.createSession(userId)).token;
  };

  const codeFor = async (challenge: string) => {
    const session = await browserSessionOf(owner);

    const response = await served(app)
      .post('/api/auth/desktop/code')
      .set('Authorization', `Bearer ${session}`)
      .send({ challenge })
      .expect(200);

    return z.object({ code: z.string() }).parse(response.body).code;
  };

  const redeem = (code: string, verifier: string) =>
    served(app).post('/api/auth/desktop/session').send({ code, verifier });

  const cookiesOf = (response: { headers: Record<string, unknown> }) =>
    z
      .array(z.string())
      .parse([response.headers['set-cookie']].flat())
      .map((each) => each.split(';')[0])
      .join('; ');

  beforeAll(async () => {
    app = await openApp((module) =>
      module.overrideProvider(SESSION_READER).useClass(BetterAuthSessionReader),
    );
    const seat = await seatTeam(
      app.get<DrizzleDatabase>(DRIZZLE),
      `desktop-sign-in-${randomUUID().slice(0, 8)}`,
    );
    owner = seat.owner;
    unseat = seat.unseat;
  });

  afterAll(async () => {
    await unseat();
    await app.close();
  });

  it('gives the desktop app its own session for the person who signed in in the browser', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(challenge);

    const redeemed = await redeem(code, verifier).expect(200);

    const session = await served(app)
      .get('/api/auth/get-session')
      .set('Cookie', cookiesOf(redeemed))
      .expect(200);

    expect(session.body).toMatchObject({ user: { id: owner } });
  });

  it('hands out a code only to a signed-in person', async () => {
    await served(app)
      .post('/api/auth/desktop/code')
      .send({ challenge: pkce().challenge })
      .expect(401);
  });

  it('does not sign in an app that does not hold the verifier of the code', async () => {
    const code = await codeFor(pkce().challenge);

    await redeem(code, pkce().verifier).expect(400);
  });

  it('does not sign in a browser that a cross-site form sends', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(challenge);

    await served(app)
      .post('/api/auth/desktop/session')
      .type('form')
      .send({ code, verifier })
      .expect(415);
    await served(app)
      .post('/api/auth/desktop/session')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ code, verifier })
      .expect(403);
    await redeem(code, verifier).expect(200);
  });

  it('does not sign in with a code that has expired', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(challenge);
    await app
      .get<DrizzleDatabase>(DRIZZLE)
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        eq(
          verification.identifier,
          `desktop-sign-in:${createHash('sha256').update(code).digest('base64url')}`,
        ),
      );

    await redeem(code, verifier).expect(400);
  });

  it('signs in only once with a code', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(challenge);

    await redeem(code, verifier).expect(200);
    await redeem(code, verifier).expect(400);
  });

  it('burns a code after a wrong verifier, so that no one can guess it', async () => {
    const { verifier, challenge } = pkce();
    const code = await codeFor(challenge);

    await redeem(code, pkce().verifier).expect(400);
    await redeem(code, verifier).expect(400);
  });
});
