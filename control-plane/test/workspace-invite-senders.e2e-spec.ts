import { randomUUID } from 'node:crypto';

import {
  INVITE_MAIL,
  type InviteToSend,
} from '@identity/application/ports/invite-mail.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

interface Invite {
  readonly id: string;
}

describe('an invitation and the admin who sent it (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let workspaceId: string;
  let guest: string;
  const guests: string[] = [];
  const seats: Awaited<ReturnType<typeof seatTeam>>[] = [];
  const sent: InviteToSend[] = [];

  const emailOf = (id: string) => `${id}@example.com`;
  const as = (user: string) => ({ [TEST_USER_HEADER]: user });
  const path = (rest: string) => `/api/workspaces/${workspaceId}${rest}`;
  const link = () =>
    [...sent].reverse().find((each) => each.to === emailOf(guest))?.token ?? '';
  const accept = (token = link()) =>
    served(app).post(`/api/invites/${token}/accept`).set(as(guest));
  const roleOf = async (user: string) => {
    const [found] = await db
      .select({
        role: schema.workspaceMember.role,
        suspendedAt: schema.workspaceMember.suspendedAt,
      })
      .from(schema.workspaceMember)
      .where(
        and(
          eq(schema.workspaceMember.workspaceId, workspaceId),
          eq(schema.workspaceMember.userId, user),
        ),
      );

    return found as typeof found | undefined;
  };
  const setRole = (role: 'admin' | 'member') =>
    served(app)
      .patch(path(`/members/${seat.member}`))
      .set(as(seat.owner))
      .send({ role })
      .expect(204);
  const suspend = () =>
    served(app)
      .put(path(`/members/${seat.member}/suspension`))
      .set(as(seat.owner));
  const listed = async () =>
    bodyOf<Invite[]>(
      await served(app).get(path('/invites')).set(as(seat.owner)).expect(200),
    );
  const shown = async () =>
    bodyOf<{ status: string }>(
      await served(app).get(`/api/invites/${link()}`).expect(200),
    ).status;
  const joins = async () => {
    expect(await shown()).toBe('pending');
    expect(await listed()).toHaveLength(1);
    await accept().expect(200);
    await eventually(async () => (await roleOf(guest))?.role === 'admin');

    return roleOf(guest);
  };

  beforeAll(async () => {
    app = await openApp((module) =>
      module.overrideProvider(INVITE_MAIL).useValue({
        send: async (invite: InviteToSend) => {
          sent.push(invite);
        },
      }),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    for (const each of seats) {
      await each.unseat();
    }
    await db.delete(schema.user).where(inArray(schema.user.id, guests));
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `senders-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, workspaceId);
    seats.push(seat);
    guest = randomUUID();
    guests.push(guest);
    await db
      .insert(schema.user)
      .values({ id: guest, name: 'Zoe', email: emailOf(guest) });
    await setRole('admin');
    await served(app)
      .post(path('/invites'))
      .set(as(seat.member))
      .send({ emails: [emailOf(guest)], role: 'admin', teamIds: [] })
      .expect(200);
  });

  it('works while its sender is an admin', async () => {
    expect(await joins()).toMatchObject({ role: 'admin' });
  });

  it('works after its sender is suspended', async () => {
    await suspend().expect(204);

    expect(await joins()).toMatchObject({ role: 'admin' });
  });

  it('works after its sender has left', async () => {
    await served(app).post(path('/leave')).set(as(seat.member)).expect(204);

    expect(await joins()).toMatchObject({ role: 'admin' });
  });

  it('works after its sender is only a member', async () => {
    await setRole('member');

    expect(await joins()).toMatchObject({ role: 'admin' });
  });

  it('works where no sender is stored', async () => {
    await db
      .update(schema.workspaceInvite)
      .set({ invitedById: null })
      .where(eq(schema.workspaceInvite.workspaceId, workspaceId));

    expect(await joins()).toMatchObject({ role: 'admin' });
  });

  it('can be revoked by another admin after its sender is suspended', async () => {
    await suspend().expect(204);
    const [invite] = await listed();

    await served(app)
      .delete(path(`/invites/${invite.id}`))
      .set(as(seat.owner))
      .expect(204);

    await accept().expect(409);
    expect(await roleOf(guest)).toBeUndefined();
  });
});
