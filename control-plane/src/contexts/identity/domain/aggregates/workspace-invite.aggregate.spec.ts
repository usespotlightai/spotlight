import { WorkspaceInvite } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { InviteNotPendingError } from '@identity/domain/exceptions/invite-not-pending.error';
import { InviteStoppedError } from '@identity/domain/exceptions/invite-stopped.error';
import { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import { InviteId } from '@identity/domain/value-objects/invite-id.vo';
import { InviteSpec } from '@identity/domain/value-objects/invite-spec.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-12T09:00:00.000Z');
const LATER = new Date('2026-09-13T09:00:00.000Z');
const AFTER_IT_RUNS_OUT = new Date('2026-10-12T09:00:00.000Z');

const ada = UserId.of('user_ada');
const inviter = UserId.of('user_leon');
const grace = UserId.of('user_grace');
const acme = WorkspaceId.of('ws_1');
const ACME = Workspace.rehydrate({
  id: acme,
  name: WorkspaceName.of('Acme'),
  slug: WorkspaceSlug.of('acme'),
  members: [
    { userId: inviter, role: WorkspaceRole.owner, suspendedAt: null },
    { userId: grace, role: WorkspaceRole.admin, suspendedAt: null },
  ],
  version: 0,
});
const hash = (of: string) => TokenHash.of(of.repeat(64).slice(0, 64));

const spec = (role = WorkspaceRole.member, teams = ['team_1']) =>
  InviteSpec.of(
    role,
    teams.map((id) => TeamId.of(id)),
  );

const created = (to = 'ada@example.com') =>
  WorkspaceInvite.create({
    id: InviteId.of('invite_1'),
    workspaceId: acme,
    email: EmailAddress.of(to),
    spec: spec(),
    tokenHash: hash('a'),
    invitedBy: inviter,
    now: NOW,
  });

const acceptedIn = (
  workspace: Workspace,
  invite: WorkspaceInvite,
  as = 'ada@example.com',
) =>
  invite.acceptBySomeone({
    who: ada,
    signedInAs: EmailAddress.of(as),
    workspace,
    now: LATER,
  });

const acceptedBy = (invite: WorkspaceInvite, as = 'ada@example.com') =>
  acceptedIn(ACME, invite, as);

const resent = (invite: WorkspaceInvite, now = LATER) =>
  invite.resend({
    spec: spec(WorkspaceRole.admin, ['team_2']),
    tokenHash: hash('b'),
    by: grace,
    now,
  });

const stored = (
  over: Partial<Parameters<typeof WorkspaceInvite.rehydrate>[0]>,
) =>
  WorkspaceInvite.rehydrate({
    id: InviteId.of('invite_1'),
    workspaceId: acme,
    email: EmailAddress.of('ada@example.com'),
    spec: spec(),
    tokenHash: hash('a'),
    invitedBy: inviter,
    invitedAt: NOW,
    expiresAt: LATER,
    stage: { kind: 'pending' },
    version: 1,
    ...over,
  });

describe('WorkspaceInvite', () => {
  it('says it was created, with the role and teams it grants', () => {
    expect(created().pullEvents()).toMatchObject([
      {
        kind: 'workspace-invite.created',
        resent: false,
        spec: { role: WorkspaceRole.member, teams: [{ value: 'team_1' }] },
      },
    ]);
  });

  it('is pending until anything happens to it', () => {
    expect(created().statusAt(NOW, ACME)).toBe('pending');
  });

  it('runs out a fortnight after it was sent', () => {
    expect(created().statusAt(LATER, ACME)).toBe('pending');
    expect(created().statusAt(AFTER_IT_RUNS_OUT, ACME)).toBe('expired');
  });

  it('is taken up by the person it was sent to, carrying its settings to them', () => {
    const accepted = acceptedBy(created());

    expect(accepted.statusAt(LATER, ACME)).toBe('accepted');
    expect(accepted.acceptedBy).toBe(ada);
    expect(accepted.pullEvents()).toMatchObject([
      { kind: 'workspace-invite.created' },
      {
        kind: 'workspace-invite.accepted',
        userId: ada,
        spec: { role: WorkspaceRole.member },
      },
    ]);
  });

  it('rejects somebody signed in as anybody else', () => {
    expect(() => acceptedBy(created(), 'someone@example.com')).toThrow(
      /sent to ada@example.com/,
    );
  });

  it('minds nothing but the mailbox in how an address was written', () => {
    const accepted = acceptedBy(created('Ada@Example.com'), 'ADA@example.com ');

    expect(accepted.statusAt(LATER, ACME)).toBe('accepted');
  });

  it('cannot be taken up twice', () => {
    expect(() => acceptedBy(acceptedBy(created()))).toThrow(
      /already been accepted/,
    );
  });

  it('cannot be taken up once it has run out', () => {
    expect(() =>
      created().acceptBySomeone({
        who: ada,
        signedInAs: EmailAddress.of('ada@example.com'),
        workspace: ACME,
        now: AFTER_IT_RUNS_OUT,
      }),
    ).toThrow(/has expired/);
  });

  it('cannot be taken up once it has been taken back', () => {
    expect(() => acceptedBy(created().revoke(inviter, LATER))).toThrow(
      /been revoked/,
    );
  });

  it('is revoked once however often revoke is called, and says so once, naming who revoked it', () => {
    const revoked = created().revoke(ada, LATER);

    expect(revoked.revoke(inviter, AFTER_IT_RUNS_OUT)).toBe(revoked);
    expect(revoked.statusAt(LATER, ACME)).toBe('revoked');
    expect(revoked.pullEvents()).toMatchObject([
      { kind: 'workspace-invite.created' },
      { kind: 'workspace-invite.revoked', by: ada },
    ]);
  });

  it('is waiting while it is pending or stopped, and not once it has ended', () => {
    expect(created().waitingStatusAt(LATER, ACME)).toBe('pending');
    expect(stored({ invitedBy: null }).waitingStatusAt(NOW, ACME)).toBe(
      'stopped',
    );
    expect(() => created().waitingStatusAt(AFTER_IT_RUNS_OUT, ACME)).toThrow(
      /has expired/,
    );
  });

  describe('whose sender', () => {
    const during = new Date('2026-09-12T12:00:00.000Z');
    const senderIs = (
      role: WorkspaceRole | null,
      suspendedAt: Date | null = null,
    ) =>
      Workspace.rehydrate({
        id: acme,
        name: WorkspaceName.of('Acme'),
        slug: WorkspaceSlug.of('acme'),
        members: [
          { userId: grace, role: WorkspaceRole.owner, suspendedAt: null },
          ...(role ? [{ userId: inviter, role, suspendedAt }] : []),
        ],
        version: 0,
      });

    it.each([
      ['is suspended', senderIs(WorkspaceRole.admin, during)],
      ['is a suspended owner', senderIs(WorkspaceRole.owner, during)],
      ['is only a member now', senderIs(WorkspaceRole.member)],
      ['is not in the workspace', senderIs(null)],
    ])('%s: stops, until an admin resends it', (_, workspace) => {
      expect(created().statusAt(LATER, workspace)).toBe('stopped');
      expect(() => acceptedIn(workspace, created())).toThrow(
        'This invitation no longer works. Ask an admin of the workspace to send a new one.',
      );
      expect(
        acceptedIn(workspace, resent(created())).statusAt(LATER, workspace),
      ).toBe('accepted');
    });

    it.each([WorkspaceRole.admin, WorkspaceRole.owner])(
      'is an active $value: works',
      (role) => {
        expect(acceptedIn(senderIs(role), created()).acceptedBy).toBe(ada);
      },
    );

    it('is not stored: stops', () => {
      expect(() =>
        acceptedBy(stored({ invitedBy: null, expiresAt: AFTER_IT_RUNS_OUT })),
      ).toThrow(InviteStoppedError);
    });

    it('is never looked up in another workspace', () => {
      expect(() =>
        acceptedBy(
          stored({
            workspaceId: WorkspaceId.of('ws_2'),
            expiresAt: AFTER_IT_RUNS_OUT,
          }),
        ),
      ).toThrow(/a workspace it does not belong to/);
    });

    it('is nobody to tell a person it was not sent to about', () => {
      expect(() =>
        acceptedIn(senderIs(null), created(), 'someone@example.com'),
      ).toThrow(/sent to ada@example.com/);
    });
  });

  it('cannot be taken back once it has been accepted', () => {
    expect(() => acceptedBy(created()).revoke(inviter, LATER)).toThrow(
      /already been accepted/,
    );
  });

  it('a resent invite carries a new link, its new settings, and a fresh fortnight', () => {
    const invite = created();
    const resentInvite = resent(invite, AFTER_IT_RUNS_OUT);

    expect(resentInvite.id).toBe(invite.id);
    expect(resentInvite.tokenHash.value).toBe(hash('b').value);
    expect(resentInvite.spec.role).toBe(WorkspaceRole.admin);
    expect(resentInvite.spec.teams.map((each) => each.value)).toEqual([
      'team_2',
    ]);
    expect(resentInvite.invitedBy).toBe(grace);
    expect(resentInvite.statusAt(AFTER_IT_RUNS_OUT, ACME)).toBe('pending');
    expect(resentInvite.expiresAt.getTime()).toBeGreaterThan(
      AFTER_IT_RUNS_OUT.getTime(),
    );
    expect(resentInvite.pullEvents()).toMatchObject([
      { kind: 'workspace-invite.created', resent: false },
      { kind: 'workspace-invite.created', resent: true },
    ]);
  });

  it('is not resent once accepted or revoked', () => {
    expect(() => resent(acceptedBy(created()))).toThrow(InviteNotPendingError);
    expect(() => resent(created().revoke(inviter, LATER))).toThrow(
      InviteNotPendingError,
    );
  });

  it('counts as ended only once accepted or revoked, not once run out', () => {
    expect(created().ended).toBe(false);
    expect(created().revoke(inviter, LATER).ended).toBe(true);
    expect(acceptedBy(created()).ended).toBe(true);
  });

  it('rehydrates as accepted by an account since deleted', () => {
    const read = stored({ stage: { kind: 'accepted', at: LATER, by: null } });

    expect(read.statusAt(LATER, ACME)).toBe('accepted');
    expect(read.ended).toBe(true);
  });

  it('rehydrates with an inviter whose account was since deleted', () => {
    expect(stored({ invitedBy: null }).statusAt(NOW, ACME)).toBe('stopped');
  });

  it('does not rehydrate at a version it could never have been written at', () => {
    expect(() => stored({ version: -1 })).toThrow(/impossible version/);
  });

  it('carries the version it was read at through every change, so a stale write is caught', () => {
    const read = stored({ version: 4, expiresAt: AFTER_IT_RUNS_OUT });

    expect(acceptedBy(read).version).toBe(4);
    expect(read.revoke(inviter, NOW).version).toBe(4);
    expect(resent(read).version).toBe(4);
  });

  const offered = (
    existing: WorkspaceInvite | null,
    over: { holder?: UserId; role?: WorkspaceRole } = {},
  ) =>
    WorkspaceInvite.offer(existing, {
      id: InviteId.of('invite_2'),
      workspace: ACME,
      email: EmailAddress.of('ada@example.com'),
      holder: over.holder ?? null,
      spec: spec(over.role),
      tokenHash: hash('c'),
      invitedBy: over.role ? grace : inviter,
      now: LATER,
    });

  it('creates a new invite where there is no pending one', () => {
    const offer = offered(null);

    const invite = 'invite' in offer ? offer.invite : undefined;

    expect(offer.outcome).toBe('invited');
    expect(invite?.id.value).toBe('invite_2');
    expect(invite?.invitedAt).toBe(LATER);
  });

  it('resends the pending invite, with the settings requested now, rather than creating a second', () => {
    const offer = offered(stored({ expiresAt: NOW }), {
      role: WorkspaceRole.admin,
    });

    const invite = 'invite' in offer ? offer.invite : undefined;

    expect(offer.outcome).toBe('resent');
    expect(invite?.id.value).toBe('invite_1');
    expect(invite?.spec.invitedAs).toBe('admin');
    expect(invite?.invitedBy).toBe(grace);
    expect(invite?.statusAt(LATER, ACME)).toBe('pending');
  });

  it('sends no second invite to somebody who took theirs up moments ago and is about to be in the workspace', () => {
    const minutesAgo = (minutes: number) =>
      stored({
        stage: {
          kind: 'accepted',
          at: new Date(LATER.getTime() - minutes * 60_000),
          by: ada,
        },
      });

    expect(offered(minutesAgo(0)).outcome).toBe('already-a-member');
    expect(offered(minutesAgo(9)).outcome).toBe('already-a-member');
    expect(offered(minutesAgo(10)).outcome).toBe('invited');
  });

  it('invites nobody whose address belongs to somebody already in the workspace', () => {
    expect(offered(null, { holder: inviter }).outcome).toBe('already-a-member');
    expect(offered(null, { holder: UserId.of('user_elsewhere') }).outcome).toBe(
      'invited',
    );
  });

  it('tells its status from when it was accepted, revoked and runs out', () => {
    const status = (over: {
      acceptedAt?: Date;
      revokedAt?: Date;
      expiresAt?: Date;
      senderIsAdmin?: boolean;
    }) =>
      WorkspaceInvite.statusOf(
        {
          acceptedAt: over.acceptedAt ?? null,
          revokedAt: over.revokedAt ?? null,
          expiresAt: over.expiresAt ?? LATER,
          senderIsAdmin: over.senderIsAdmin ?? true,
        },
        NOW,
      );

    expect(status({})).toBe('pending');
    expect(status({ acceptedAt: NOW })).toBe('accepted');
    expect(status({ revokedAt: NOW })).toBe('revoked');
    expect(status({ expiresAt: NOW })).toBe('expired');
    expect(status({ senderIsAdmin: false })).toBe('stopped');
    expect(status({ senderIsAdmin: false, acceptedAt: NOW })).toBe('accepted');
    expect(status({ senderIsAdmin: false, revokedAt: NOW })).toBe('revoked');
    expect(status({ senderIsAdmin: false, expiresAt: NOW })).toBe('expired');
  });
});
