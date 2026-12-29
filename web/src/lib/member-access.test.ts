import { describe, expect, it } from 'vitest';

import {
  confirmLabel,
  describeLeft,
  describeUnread,
  type LeftAccess,
  type RevocableAccess,
  trustsAbout,
} from '@/lib/member-access';
import type { WorkspaceInvite } from '@/lib/members';
import { oidcTrust, workspaceToken } from '@/mocks/world/settings';

const TERRAFORM = workspaceToken('terraform');
const REPORTS = workspaceToken('reports');
const FIRST = oidcTrust('first');
const SECOND = oidcTrust('second');

const INVITE: WorkspaceInvite = {
  id: 'invite_ravi',
  email: 'ravi.shah@acme.dev',
  role: 'admin',
  teams: [],
  invitedBy: { id: 'user_3', name: 'Maya Chen', image: null },
  invitedAt: '2026-10-08T12:00:00.000Z',
  expiresAt: '2026-10-22T12:00:00.000Z',
};

const saying = (
  left: Partial<LeftAccess>,
  before: Partial<Parameters<typeof describeLeft>[3]> = {},
) =>
  describeLeft(
    'suspend',
    'Maya Chen',
    {
      tokens: [],
      trusts: [],
      invites: [],
      accepted: [],
      unread: { tokens: false, trusts: false, invites: false },
      ...left,
    },
    { tried: new Set([TERRAFORM.id, INVITE.id]), trustsRead: true, ...before },
  );

describe('describeLeft', () => {
  it('says which tokens still work, and to try again those it tried', () => {
    expect(saying({ tokens: [TERRAFORM] })).toBe(
      'Maya Chen is suspended, but terraform still works. Try again.',
    );
    expect(saying({ tokens: [TERRAFORM, REPORTS] })).toBe(
      'Maya Chen is suspended, but terraform and reports still work. Try again.',
    );
    expect(saying({ tokens: [REPORTS] })).toBe(
      'Maya Chen is suspended, but reports still works. Revoke it too.',
    );
  });

  it('says a token may still work when the tokens could not be read again', () => {
    expect(
      saying({
        tokens: [TERRAFORM],
        unread: { tokens: true, trusts: false, invites: false },
      }),
    ).toBe('Maya Chen is suspended, but terraform may still work. Try again.');
  });

  it('names a trust made in the meantime', () => {
    expect(saying({ trusts: [FIRST] })).toBe(
      'Maya Chen is suspended, but a new OIDC trust was created: first. Check it.',
    );
    expect(saying({ trusts: [FIRST, SECOND] })).toBe(
      'Maya Chen is suspended, but new OIDC trusts were created: first and second. Check them.',
    );
  });

  it('calls no trust new that could not be read before', () => {
    expect(saying({ trusts: [FIRST] }, { trustsRead: false })).toBe(
      'Maya Chen is suspended, but an OIDC trust they created still works: first. Check it.',
    );
  });

  it('names both a token and a trust', () => {
    expect(saying({ tokens: [TERRAFORM], trusts: [FIRST] })).toBe(
      'Maya Chen is suspended, but terraform still works. Try again. Also, a new OIDC trust was created: first. Check it.',
    );
  });

  it('names an invite that still works', () => {
    expect(saying({ invites: [INVITE] })).toBe(
      'Maya Chen is suspended, but the invite to ravi.shah@acme.dev still works. Try again.',
    );
    expect(
      saying({
        tokens: [TERRAFORM],
        invites: [INVITE],
        unread: { tokens: false, trusts: false, invites: true },
      }),
    ).toBe(
      'Maya Chen is suspended, but terraform still works. Try again. Also, the invite to ravi.shah@acme.dev may still work. Try again.',
    );
  });

  it('says that an invite it did not try still works, without asking to revoke it', () => {
    expect(saying({ invites: [INVITE] }, { tried: new Set() })).toBe(
      'Maya Chen is suspended, but the invite to ravi.shah@acme.dev still works.',
    );
  });

  it('says that an invite was accepted before it was revoked', () => {
    expect(saying({ accepted: [INVITE] })).toBe(
      'Maya Chen is suspended, but ravi.shah@acme.dev already accepted the invite. Check the member list.',
    );
  });

  it('says nothing when nothing is known to be left', () => {
    expect(
      saying({ unread: { tokens: true, trusts: true, invites: false } }),
    ).toBe(null);
  });
});

describe('describeUnread', () => {
  it('names what could not be checked, and nothing else', () => {
    expect(
      describeUnread({ tokens: true, trusts: false, invites: false }),
    ).toBe('Couldn’t check tokens.');
    expect(
      describeUnread({ tokens: false, trusts: true, invites: false }),
    ).toBe('Couldn’t check OIDC trusts.');
    expect(describeUnread({ tokens: true, trusts: true, invites: false })).toBe(
      'Couldn’t check tokens and OIDC trusts.',
    );
    expect(describeUnread({ tokens: true, trusts: true, invites: true })).toBe(
      'Couldn’t check tokens, OIDC trusts and invites.',
    );
    expect(
      describeUnread({ tokens: false, trusts: false, invites: false }),
    ).toBeNull();
  });
});

const picked = (tokens: number, invites: number): RevocableAccess => ({
  tokens: Array.from({ length: tokens }, () => TERRAFORM),
  invites: Array.from({ length: invites }, () => INVITE),
});

describe('the words of the dialog', () => {
  it('says whether tokens, invites or both are revoked', () => {
    expect(confirmLabel('suspend', picked(0, 2), false)).toBe(
      'Suspend and revoke 2 invites',
    );
    expect(confirmLabel('suspend', picked(1, 1), false)).toBe(
      'Suspend and revoke selected',
    );
    expect(confirmLabel('suspend', picked(0, 1), true)).toBe('Revoke 1 invite');
    expect(confirmLabel('suspend', picked(1, 1), true)).toBe('Revoke selected');
  });

  it('says what a change of role does with the tokens', () => {
    expect(confirmLabel('make-member', picked(2, 0), false)).toBe(
      'Change role and revoke 2 tokens',
    );
    expect(confirmLabel('make-member', picked(0, 0), false)).toBe(
      'Change role',
    );
  });

  it('speaks of one trust or of several', () => {
    expect(trustsAbout(1)).toBe(
      'This trust still issues tokens to the workload. Verify that you own it.',
    );
    expect(trustsAbout(2)).toBe(
      'These trusts still issue tokens to the workloads. Verify that you own them.',
    );
  });
});
