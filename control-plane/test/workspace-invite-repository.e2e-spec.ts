import { WorkspaceInvite } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { AlreadyInvitedError } from '@identity/domain/exceptions/already-invited.error';
import { InviteVersionConflictError } from '@identity/domain/exceptions/invite-version-conflict.error';
import { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import { InviteId } from '@identity/domain/value-objects/invite-id.vo';
import { InviteSpec } from '@identity/domain/value-objects/invite-spec.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { DrizzleWorkspaceInviteRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace-invite.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const SENT = new Date('2026-09-12T09:00:00.000Z');
const NOW = new Date('2026-09-13T09:00:00.000Z');
const ACME = WorkspaceId.of('ws_1');

const workspaceOf = (invite: WorkspaceInvite) =>
  Workspace.rehydrate({
    id: ACME,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      {
        userId: present(invite.invitedBy),
        role: WorkspaceRole.owner,
        suspendedAt: null,
      },
    ],
    version: 0,
  });

describe('DrizzleWorkspaceInviteRepository (e2e)', () => {
  let database: TestDatabase;
  let invites: DrizzleWorkspaceInviteRepository;
  const recorded: DomainEvent[] = [];
  let sequence = 0;

  const newInvite = (
    email = 'ada@example.com',
    teams = ['team_1', 'team_2'],
    invitedBy = 'user_leon',
  ) => {
    sequence += 1;

    return WorkspaceInvite.create({
      id: InviteId.of(`invite_${sequence}`),
      workspaceId: ACME,
      email: EmailAddress.of(email),
      spec: InviteSpec.of(
        WorkspaceRole.admin,
        teams.map((each) => TeamId.of(each)),
      ),
      tokenHash: TokenHash.of(`${sequence}`.padStart(64, '0')),
      invitedBy: UserId.of(invitedBy),
      now: SENT,
    });
  };

  const accepted = (invite: WorkspaceInvite, by = 'user_ada') =>
    invite.acceptBySomeone({
      who: UserId.of(by),
      signedInAs: EmailAddress.of('ada@example.com'),
      workspace: workspaceOf(invite),
      now: NOW,
    });

  const readBack = async (invite: WorkspaceInvite) =>
    present(await invites.find(invite.id));

  beforeAll(async () => {
    database = await openDatabase('workspace_invites');
    await database.db.insert(schema.user).values(
      ['user_leon', 'user_ada', 'user_left', 'user_gone'].map((id) => ({
        id,
        name: id,
        email: `${id}@example.com`,
      })),
    );
    await database.db
      .insert(schema.workspace)
      .values({ id: 'ws_1', name: 'Acme', slug: 'acme' });
    await database.db.insert(schema.team).values([
      {
        id: 'team_1',
        workspaceId: 'ws_1',
        key: 'platform',
        name: 'Platform',
        origin: 'configuration',
      },
      {
        id: 'team_2',
        workspaceId: 'ws_1',
        key: 'mobile',
        name: 'Mobile',
        origin: 'configuration',
      },
    ]);
    invites = new DrizzleWorkspaceInviteRepository(
      new DrizzleContext(database.db),
      {
        dispatch: async (events) => {
          recorded.push(...events);
        },
      },
    );
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await database.db.delete(schema.workspaceInvite);
    recorded.length = 0;
  });

  it('stores an invite with its role and teams, at its first version', async () => {
    const invite = newInvite();
    await invites.add(invite);

    const read = await readBack(invite);

    expect(read.version).toBe(0);
    expect(read.spec.invitedAs).toBe('admin');
    expect(read.spec.teams.map((each) => each.value).sort()).toEqual([
      'team_1',
      'team_2',
    ]);
    expect(recorded.map((each) => each.kind)).toEqual([
      'workspace-invite.created',
    ]);
    expect((await invites.withToken(invite.tokenHash))?.id.value).toBe(
      invite.id.value,
    );
  });

  it('finds the latest invite to an address, however it was written', async () => {
    const invite = newInvite('Ada@Example.com');
    await invites.add(invite);

    expect(
      (await invites.latestTo(ACME, EmailAddress.of('ADA@example.com')))?.id
        .value,
    ).toBe(invite.id.value);
  });

  it('finds an ended latest invite to an address whose invites were all accepted or revoked', async () => {
    const taken = newInvite();
    await invites.add(taken);
    await invites.save(accepted(await readBack(taken)));
    const revoked = newInvite();
    await invites.add(revoked);
    await invites.save(
      (await readBack(revoked)).revoke(UserId.of('user_leon'), NOW),
    );

    expect(
      (await invites.latestTo(ACME, EmailAddress.of('ada@example.com')))?.ended,
    ).toBe(true);
  });

  it('keeps every account an invite names', async () => {
    const invite = newInvite('ada@example.com', [], 'user_left');
    await invites.add(invite);

    await expect(
      database.db.delete(schema.user).where(eq(schema.user.id, 'user_left')),
    ).rejects.toThrow(DrizzleQueryError);
    expect((await readBack(invite)).invitedBy?.value).toBe('user_left');
  });

  it('keeps the teams it was sent for as they were, after one of them is deleted', async () => {
    await database.db.insert(schema.team).values({
      id: 'team_9',
      workspaceId: 'ws_1',
      key: 'gone',
      name: 'Gone',
      origin: 'configuration',
    });
    const invite = newInvite('ada@example.com', ['team_1', 'team_9']);
    await invites.add(invite);
    await database.db.delete(schema.team).where(eq(schema.team.id, 'team_9'));

    expect(
      (await readBack(invite)).spec.teams.map((each) => each.value).sort(),
    ).toEqual(['team_1', 'team_9']);
  });

  it('removes an invite only at the version it was read', async () => {
    const invite = newInvite();
    await invites.add(invite);
    const read = await readBack(invite);
    await invites.save(read.revoke(UserId.of('user_leon'), NOW));

    await expect(invites.remove(read)).rejects.toThrow(
      InviteVersionConflictError,
    );
    await invites.remove(await readBack(invite));
    expect(await invites.withToken(invite.tokenHash)).toBeNull();
  });

  it('leaves the team links alone on a save that keeps the spec', async () => {
    const invite = newInvite();
    await invites.add(invite);
    await database.db
      .delete(schema.workspaceInviteTeam)
      .where(eq(schema.workspaceInviteTeam.teamId, 'team_2'));

    await invites.save(
      (await readBack(invite)).revoke(UserId.of('user_leon'), NOW),
    );

    expect(
      (await readBack(invite)).spec.teams.map((each) => each.value),
    ).toEqual(['team_1']);
  });

  it('rejects a second pending invite to the same address', async () => {
    await invites.add(newInvite());

    await expect(invites.add(newInvite())).rejects.toThrow(AlreadyInvitedError);
  });

  it('creates a new invite once the last one was revoked', async () => {
    const first = newInvite();
    await invites.add(first);
    await invites.save(
      (await readBack(first)).revoke(UserId.of('user_leon'), NOW),
    );

    await expect(invites.add(newInvite())).resolves.toBeUndefined();
  });

  it('rejects a revoke read before the invite was accepted, and records nothing for it', async () => {
    const invite = newInvite();
    await invites.add(invite);
    recorded.length = 0;
    const acceptor = await readBack(invite);
    const revoker = await readBack(invite);

    await invites.save(accepted(acceptor));

    await expect(
      invites.save(revoker.revoke(UserId.of('user_leon'), NOW)),
    ).rejects.toThrow(InviteVersionConflictError);
    expect((await readBack(invite)).acceptedAt).toEqual(NOW);
    expect((await readBack(invite)).version).toBe(1);
    expect(recorded.map((each) => each.kind)).toEqual([
      'workspace-invite.accepted',
    ]);
  });

  it('stores the new link and spec of an invite resent', async () => {
    const invite = newInvite();
    await invites.add(invite);

    await invites.save(
      (await readBack(invite)).resend({
        spec: InviteSpec.of(WorkspaceRole.member, [TeamId.of('team_2')]),
        tokenHash: TokenHash.of('f'.repeat(64)),
        by: UserId.of('user_ada'),
        now: NOW,
      }),
    );

    const read = await readBack(invite);
    expect(read.tokenHash.value).toBe('f'.repeat(64));
    expect(read.spec.invitedAs).toBe('member');
    expect(read.spec.teams.map((each) => each.value)).toEqual(['team_2']);
    expect(read.invitedBy?.value).toBe('user_ada');
  });
});
