import { describe, expect, it } from 'vitest';

import {
  confirmLabel,
  describeLeft,
  describeUnread,
  type LeftAccess,
  trustsAbout,
} from '@/lib/member-access';
import { oidcTrust, workspaceToken } from '@/mocks/world/settings';

const TERRAFORM = workspaceToken('terraform');
const REPORTS = workspaceToken('reports');
const FIRST = oidcTrust('first');
const SECOND = oidcTrust('second');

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
      unread: { tokens: false, trusts: false },
      ...left,
    },
    { tried: new Set([TERRAFORM.id]), trustsRead: true, ...before },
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
      saying({ tokens: [TERRAFORM], unread: { tokens: true, trusts: false } }),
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

  it('says only what is done when nothing is known to be left', () => {
    expect(saying({ unread: { tokens: true, trusts: true } })).toBe(
      'Maya Chen is suspended.',
    );
  });
});

describe('describeUnread', () => {
  it('names what could not be checked, and nothing else', () => {
    expect(describeUnread({ tokens: true, trusts: false })).toBe(
      'Sorry, the tokens couldn’t be checked.',
    );
    expect(describeUnread({ tokens: false, trusts: true })).toBe(
      'Sorry, the OIDC trusts couldn’t be checked.',
    );
    expect(describeUnread({ tokens: true, trusts: true })).toBe(
      'Sorry, the tokens and OIDC trusts couldn’t be checked.',
    );
    expect(describeUnread({ tokens: false, trusts: false })).toBeNull();
  });
});

describe('the words of the dialog', () => {
  it('says what a change of role does with the tokens', () => {
    expect(confirmLabel('make-member', 2, false)).toBe(
      'Change role and revoke 2 tokens',
    );
    expect(confirmLabel('make-member', 0, false)).toBe('Change role');
  });

  it('speaks of one trust or of several', () => {
    expect(trustsAbout(1)).toBe(
      'It keeps giving tokens to this workload. Check that the workload is yours.',
    );
    expect(trustsAbout(2)).toBe(
      'They keep giving tokens to these workloads. Check that the workloads are yours.',
    );
  });
});
