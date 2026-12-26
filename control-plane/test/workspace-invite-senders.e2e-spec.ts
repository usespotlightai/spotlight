import { randomUUID } from 'node:crypto';

import { AcceptInviteCommand } from '@identity/application/commands/accept-invite.command';
import { SuspendMemberCommand } from '@identity/application/commands/suspend-member.command';
import {
  INVITE_MAIL,
  type InviteToSend,
} from '@identity/application/ports/invite-mail.port';
import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

interface Invite {
  readonly id: string;
  readonly status: string;
}

const NO_LONGER_WORKS =
  'This invitation no longer works. Ask an admin of the workspace to send a new one.';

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
  const expectStopped = async () => {
    const answer = await accept().expect(409);

    expect(JSON.stringify(answer.body)).toContain(NO_LONGER_WORKS);
    expect(JSON.stringify(answer.body)).not.toMatch(/suspend/i);
    expect(await roleOf(guest)).toBeUndefined();
    expect(await shown()).toBe('stopped');
    expect(await listed()).toMatchObject([{ status: 'stopped' }]);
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
    expect(await shown()).toBe('pending');
    expect(await listed()).toMatchObject([{ status: 'pending' }]);

    await accept().expect(200);

    await eventually(async () => (await roleOf(guest))?.role === 'admin');
  });

  it('stops once its sender is suspended, and works again once they are back', async () => {
    await suspend().expect(204);

    await expectStopped();

    await served(app)
      .delete(path(`/members/${seat.member}/suspension`))
      .set(as(seat.owner))
      .expect(204);
    await accept().expect(200);
  });

  it('stops once its sender has left', async () => {
    expect(await shown()).toBe('pending');

    await served(app).post(path('/leave')).set(as(seat.member)).expect(204);

    await expectStopped();
  });

  it('stops once its sender is only a member', async () => {
    expect(await shown()).toBe('pending');

    await setRole('member');

    await expectStopped();
  });

  it('stops where no sender is stored', async () => {
    expect(await shown()).toBe('pending');

    await db
      .update(schema.workspaceInvite)
      .set({ invitedById: null })
      .where(eq(schema.workspaceInvite.workspaceId, workspaceId));

    await expectStopped();
  });

  it('works again, with a new link, once another admin resends it', async () => {
    await suspend().expect(204);
    const old = link();
    const [invite] = await listed();

    const resent = await served(app)
      .post(path(`/invites/${invite.id}/resend`))
      .set(as(seat.owner))
      .expect(200);

    expect(resent.body).toMatchObject({
      status: 'pending',
      invitedBy: { id: seat.owner },
    });
    await accept(old).expect(404);
    await accept().expect(200);
  });

  describe('accepted in the moment its sender is suspended', () => {
    // Runs the work in a transaction that stays open until somebody waits for it.
    const whileItIsOpen = async (
      work: () => Promise<unknown>,
      other: () => PromiseLike<{ status: number }>,
    ): Promise<number> => {
      const context = app.get(DrizzleContext);
      let finish = () => {};
      const finished = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let first: Promise<void> = Promise.resolve();
      const pid = await new Promise<number>((resolve, reject) => {
        first = context.inTransaction(async () => {
          await work();
          const { rows } = await context.db.execute<{ pid: number }>(
            sql`select pg_backend_pid() as pid`,
          );
          resolve(rows[0].pid);
          await finished;
        });
        first.catch(reject);
      });
      const second = Promise.resolve(other());

      try {
        await eventually(async () => {
          const { rows } = await db.execute(
            sql`select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`,
          );

          return rows.length > 0;
        });
      } finally {
        finish();
      }
      await first;

      return (await second).status;
    };

    it('is refused where the suspension came first', async () => {
      const status = await whileItIsOpen(
        () =>
          app
            .get(CommandBus)
            .execute(
              new SuspendMemberCommand(workspaceId, seat.member, seat.owner),
            ),
        () => accept(),
      );

      expect(status).toBe(409);
      expect((await roleOf(seat.member))?.suspendedAt).not.toBeNull();
      await expectStopped();
    });

    it('counts where the acceptance came first, and the suspension follows', async () => {
      const token = link();
      const status = await whileItIsOpen(
        () =>
          app
            .get(CommandBus)
            .execute(new AcceptInviteCommand(token, guest, emailOf(guest))),
        () => suspend(),
      );

      // The new member joins right after the acceptance, which changes the workspace as well. Where that comes first, the admin is told to try again.
      const isSuspended = async () =>
        (await roleOf(seat.member))?.suspendedAt !== null;

      expect([204, 409]).toContain(status);
      expect(await isSuspended()).toBe(status === 204);
      await eventually(async () => (await roleOf(guest))?.role === 'admin');
      await suspend().expect(204);
      expect(await isSuspended()).toBe(true);
    });
  });
});
