import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useEndMemberAccess } from '@/hooks/api/useEndMemberAccess';
import type { WorkspaceInviteResponseDto } from '@/lib/api';
import { oidcTrust, workspaceToken } from '@/mocks/world/settings';

const calls: string[] = [];
const suspended = vi.fn<() => unknown>();
const lowered = vi.fn<(options: unknown) => unknown>();
const deleted = vi.fn<(id: string) => unknown>();
const tokens = vi.fn<() => unknown>();
const trusts = vi.fn<() => unknown>();
const invites = vi.fn<() => unknown>();
const revokedInvite = vi.fn<() => unknown>();

vi.mock('@/lib/api', () => ({
  suspendMember: async () => {
    calls.push('suspend');
    return suspended();
  },
  changeMemberRole: async (options: unknown) => {
    calls.push('role');
    return lowered(options);
  },
  deleteWorkspaceToken: async ({ path }: { path: { id: string } }) => {
    calls.push(`revoke ${path.id}`);
    return deleted(path.id);
  },
  revokeInvite: async ({ path }: { path: { inviteId: string } }) => {
    calls.push(`revoke ${path.inviteId}`);
    return revokedInvite();
  },
  listWorkspaceInvites: async () => {
    calls.push('invites');
    return { data: invites() };
  },
  listWorkspaceTokens: async () => {
    calls.push('tokens');
    return { data: { items: tokens() } };
  },
  listWorkspaceOidcTrusts: async () => {
    calls.push('trusts');
    return { data: trusts() };
  },
}));

const TERRAFORM = workspaceToken('terraform', { issuedBy: 'user_3' });
const REPORTS = workspaceToken('reports', { issuedBy: 'user_3' });

const INVITE: WorkspaceInviteResponseDto = {
  id: 'invite_ravi',
  email: 'ravi.shah@acme.dev',
  role: 'admin',
  teams: [],
  invitedBy: { id: 'user_3', name: 'Maya Chen', image: null },
  invitedAt: '2026-10-08T12:00:00.000Z',
  expiresAt: '2026-10-22T12:00:00.000Z',
};

const ending = () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useEndMemberAccess('acme', 'ws_1'), { wrapper })
    .result;
};

const ASKED = {
  userId: 'user_3',
  name: 'Maya Chen',
  change: 'suspend',
  changed: false,
  revoke: { tokens: [TERRAFORM], invites: [] },
  unrevoked: { tokens: [], invites: [] },
  keep: new Set([REPORTS.id]),
} as const;

describe('useEndMemberAccess', () => {
  beforeEach(() => {
    calls.length = 0;
    suspended.mockReturnValue({});
    lowered.mockReturnValue({});
    deleted.mockReturnValue({});
    tokens.mockReturnValue([REPORTS]);
    trusts.mockReturnValue([]);
    invites.mockReset().mockReturnValue([]);
    revokedInvite.mockReset().mockReturnValue({});
  });

  it('suspends first, then revokes, then reads everything again', async () => {
    const result = ending();
    act(() => result.current.mutate(ASKED));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls).toEqual([
      'suspend',
      `revoke ${TERRAFORM.id}`,
      'tokens',
      'trusts',
      'invites',
    ]);
    expect(result.current.data).toEqual({
      tokens: [],
      trusts: [],
      invites: [],
      accepted: [],
      unread: { tokens: false, trusts: false, invites: false },
    });
  });

  it('says a role may or may not have changed when no answer came', async () => {
    lowered.mockReturnValue({
      error: Object.assign(new TypeError('Failed to fetch'), {
        sentRequest: { method: 'PUT', path: '/role', status: null },
      }),
    });
    const result = ending();
    act(() => result.current.mutate({ ...ASKED, change: 'make-member' }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      'Couldn’t confirm the role change. Check the current role before trying again.',
    );
  });

  it('revokes nothing when the person could not be suspended', async () => {
    suspended.mockReturnValue({ error: { message: 'Not below you.' } });
    const result = ending();
    act(() => result.current.mutate(ASKED));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Not below you.');
    expect(calls).toEqual(['suspend']);
  });

  it('answers with what still works: a token not revoked, and what was made meanwhile', async () => {
    const made = workspaceToken('made-meanwhile', { issuedBy: 'user_3' });
    const trust = oidcTrust('made-meanwhile', {
      createdBy: { id: 'user_3', name: 'Maya Chen' },
    });
    deleted.mockImplementation(() => {
      throw new Error('The workspace-token is at version 2');
    });
    tokens.mockReturnValue([{ ...TERRAFORM, version: 2 }, REPORTS, made]);
    trusts.mockReturnValue([trust]);
    const result = ending();
    act(() => result.current.mutate(ASKED));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      tokens: [{ ...TERRAFORM, version: 2 }, made],
      trusts: [trust],
      invites: [],
      accepted: [],
      unread: { tokens: false, trusts: false, invites: false },
    });
  });

  it('answers with the tokens it could not revoke when they cannot be read again', async () => {
    deleted.mockImplementation(() => {
      throw new Error('offline');
    });
    tokens.mockImplementation(() => {
      throw new Error('offline');
    });
    const result = ending();
    act(() => result.current.mutate(ASKED));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      tokens: [TERRAFORM],
      trusts: [],
      invites: [],
      accepted: [],
      unread: { tokens: true, trusts: false, invites: false },
    });
  });

  it('keeps saying what it could not revoke before while the tokens cannot be read', async () => {
    tokens.mockImplementation(() => {
      throw new Error('offline');
    });
    const result = ending();
    act(() =>
      result.current.mutate({
        ...ASKED,
        changed: true,
        revoke: { tokens: [], invites: [] },
        unrevoked: { tokens: [TERRAFORM], invites: [] },
      }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls).toEqual(['tokens', 'trusts', 'invites']);
    expect(result.current.data?.tokens).toEqual([TERRAFORM]);
  });

  it('answers with the tokens when only the trusts cannot be read', async () => {
    tokens.mockReturnValue([TERRAFORM]);
    trusts.mockImplementation(() => {
      throw new Error('offline');
    });
    const result = ending();
    act(() => result.current.mutate(ASKED));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      tokens: [TERRAFORM],
      trusts: [],
      invites: [],
      accepted: [],
      unread: { tokens: false, trusts: true, invites: false },
    });
  });

  describe('with an invite to revoke', () => {
    const withInvite = {
      ...ASKED,
      revoke: { tokens: [], invites: [INVITE] },
    };
    const answer = async () => {
      const result = ending();
      act(() => result.current.mutate(withInvite));
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      return result.current.data;
    };
    const refused = (status: number | null) => ({
      error: Object.assign(new Error('refused'), {
        sentRequest: { method: 'DELETE', path: '/invites', status },
      }),
    });

    it('revokes it after the change', async () => {
      expect(await answer()).toMatchObject({ invites: [], accepted: [] });
      expect(calls.slice(0, 2)).toEqual(['suspend', `revoke ${INVITE.id}`]);
    });

    it('answers with it where it is still open', async () => {
      revokedInvite.mockReturnValue(refused(500));
      invites.mockReturnValue([INVITE]);

      expect(await answer()).toMatchObject({ invites: [INVITE], accepted: [] });
    });

    it('tries again where the invite changed meanwhile', async () => {
      revokedInvite.mockReturnValueOnce(refused(409));

      expect(await answer()).toMatchObject({ invites: [], accepted: [] });
      expect(revokedInvite).toHaveBeenCalledTimes(2);
    });

    it('says it was accepted where it is refused twice and no longer open', async () => {
      revokedInvite.mockReturnValue(refused(409));

      expect(await answer()).toMatchObject({ invites: [], accepted: [INVITE] });
    });

    it('does not say it was accepted where only the answer was lost', async () => {
      revokedInvite.mockReturnValue(refused(null));

      expect(await answer()).toMatchObject({ invites: [], accepted: [] });
    });

    it('answers with it where the invites cannot be read again', async () => {
      revokedInvite.mockReturnValue(refused(500));
      invites.mockImplementation(() => {
        throw new Error('offline');
      });

      expect(await answer()).toMatchObject({
        invites: [INVITE],
        unread: { invites: true },
      });
    });
  });

  it('answers with an invite sent meanwhile, but not with one that is to stay', async () => {
    const kept = { ...INVITE, id: 'invite_kept' };
    invites.mockReturnValue([INVITE, kept]);
    const result = ending();
    act(() =>
      result.current.mutate({ ...ASKED, keep: new Set([REPORTS.id, kept.id]) }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.invites).toEqual([INVITE]);
  });

  it('only revokes once the change went through, and lowers a role to member', async () => {
    const result = ending();
    act(() => result.current.mutate({ ...ASKED, changed: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls[0]).toBe(`revoke ${TERRAFORM.id}`);

    act(() => result.current.mutate({ ...ASKED, change: 'make-member' }));
    await waitFor(() => expect(lowered).toHaveBeenCalledTimes(1));
    expect(lowered).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { slug: 'acme', userId: 'user_3' },
        body: { role: 'member' },
      }),
    );
  });
});
