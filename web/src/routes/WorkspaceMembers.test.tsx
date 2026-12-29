import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceMembers } from '@/routes/WorkspaceMembers';

const workspace = vi.fn<(...args: unknown[]) => unknown>();
const members = vi.fn();
const invites = vi.fn();
const membersFailing = vi.fn<(...args: unknown[]) => boolean>();
const refetchMembers = vi.fn();
const requestedMembers = vi.fn();
const changeRole = vi.fn();
const changing = vi.fn<(...args: unknown[]) => string>();
const endAccess = vi.fn();
const ending = vi.fn<(...args: unknown[]) => string>();
const tokens = vi.fn();
const trusts = vi.fn();
const listFailing = vi.fn<(...args: unknown[]) => boolean>();
const refetchTokens = vi.fn();
const unsuspend = vi.fn();
const leave = vi.fn();
const resend = vi.fn();
const resending = vi.fn<(...args: unknown[]) => string>();
const revoke = vi.fn();
const revoking = vi.fn<(...args: unknown[]) => string>();

const query = (data: unknown, failing = false, refetch = vi.fn()) => ({
  data,
  isPending: data === undefined,
  errorUpdateCount: failing ? 1 : 0,
  isFetching: false,
  refetch,
});

const mutation = (mutate: (...args: unknown[]) => void, state: string) => ({
  mutate,
  reset: vi.fn(),
  isPending: state === 'pending',
  isError: state === 'failed',
  isSuccess: state === 'done',
  error: state === 'failed' ? new Error('') : null,
  variables: undefined,
});

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: workspace() }),
}));

vi.mock('@/hooks/api/useWorkspaceMembers', () => ({
  useWorkspaceMembers: (slug: string | undefined) => {
    requestedMembers(slug);
    return query(members(), membersFailing(), refetchMembers);
  },
}));

vi.mock('@/hooks/api/useWorkspaceInvites', () => ({
  useWorkspaceInvites: () => query(invites()),
}));

vi.mock('@/hooks/api/useChangeMemberRole', () => ({
  useChangeMemberRole: () => mutation(changeRole, changing()),
}));

vi.mock('@/hooks/api/useEndMemberAccess', () => ({
  useEndMemberAccess: () => {
    const [state, setState] = useState('idle');

    return mutation((...args) => {
      setState(ending());
      endAccess(...args);
    }, state);
  },
}));

vi.mock('@/hooks/api/useWorkspaceTokens', () => ({
  useWorkspaceTokens: () => query(tokens(), listFailing(), refetchTokens),
}));

vi.mock('@/hooks/api/useOidcTrusts', () => ({
  useOidcTrusts: () => query(trusts()),
}));

vi.mock('@/hooks/api/useUnsuspendMember', () => ({
  useUnsuspendMember: () => mutation(unsuspend, 'idle'),
}));

vi.mock('@/hooks/api/useLeaveWorkspace', () => ({
  useLeaveWorkspace: () => mutation(leave, 'idle'),
}));

vi.mock('@/hooks/api/useResendInvite', () => ({
  useResendInvite: () => mutation(resend, resending()),
}));

vi.mock('@/hooks/api/useRevokeInvite', () => ({
  useRevokeInvite: () => mutation(revoke, revoking()),
}));

vi.mock('@/hooks/api/useInviteToWorkspace', () => ({
  useInviteToWorkspace: () => mutation(vi.fn(), 'idle'),
}));

const PLATFORM = { id: 'team_1', name: 'Platform' };

const GROWTH = { id: 'team_2', name: 'Growth' };

const member = (over: Record<string, unknown>) => ({
  id: 'user_1',
  name: 'Sam Rivera',
  email: 'sam@example.com',
  image: null,
  role: 'owner',
  teams: [PLATFORM, GROWTH],
  joinedAt: '2026-05-01T09:00:00.000Z',
  assignableRoles: [],
  suspendedAt: null,
  mayBeSuspended: false,
  mayBeUnsuspended: false,
  mayLeave: false,
  ...over,
});

const pendingInvite = (over: Record<string, unknown> = {}) => ({
  id: 'invite_1',
  email: 'jordan.lee@acme.dev',
  role: 'member',
  teams: [PLATFORM],
  invitedBy: { id: 'user_1', name: 'Sam Rivera', image: null },
  invitedAt: new Date(Date.now() - 86_400_000).toISOString(),
  expiresAt: new Date(Date.now() + 6 * 86_400_000 - 60_000).toISOString(),
  status: 'pending',
  ...over,
});

function Where() {
  const { search } = useLocation();
  return <p data-testid="where">{search}</p>;
}

const showing = (at = '/w/acme/settings/members') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/" element={<p>the start</p>} />
        <Route path="/w/:slug" element={<p>the workspace</p>} />
        <Route
          path="/w/:slug/settings/members"
          element={
            <>
              <WorkspaceMembers />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const answering = (left: Record<string, unknown>) =>
  endAccess.mockImplementation(
    (_: unknown, { onSuccess }: { onSuccess: (left: unknown) => void }) =>
      onSuccess({
        tokens: [],
        trusts: [],
        invites: [],
        accepted: [],
        unread: { tokens: false, trusts: false, invites: false },
        ...left,
      }),
  );

const membersList = () => screen.getByRole('list', { name: 'Members' });

const suspendedList = () => screen.getByRole('list', { name: 'Suspended' });

const invitesList = () => screen.getByRole('list', { name: 'Pending invites' });

const token = (name: string, over: Record<string, unknown> = {}) => ({
  id: `token_${name}`,
  version: 1,
  name,
  description: '',
  scopes: ['read'],
  issuedBy: 'user_3',
  issuedAt: '2026-05-01T09:00:00.000Z',
  expiresAt: null,
  ...over,
});

const trust = (key: string, by = 'user_3') => ({
  id: `trust_${key}`,
  key,
  subject: 'repo:acme/platform:ref:refs/heads/main',
  createdBy: { id: by, name: 'Maya Chen' },
});

const askToSuspendMaya = async () => {
  await userEvent.click(
    screen.getByRole('button', { name: 'Actions for Maya Chen' }),
  );
  await userEvent.click(
    await screen.findByRole('menuitem', { name: 'Suspend' }),
  );
  // A menu that closes gives the focus back, and could take it from the dialog.
  await waitFor(() =>
    expect(
      screen.queryByRole('menu', { hidden: true }),
    ).not.toBeInTheDocument(),
  );
  return within(await screen.findByRole('dialog'));
};

const makeMember = async (name: string) => {
  await userEvent.click(
    screen.getByRole('button', { name: `Actions for ${name}` }),
  );
  await userEvent.click(
    await screen.findByRole('menuitem', { name: 'Change role' }),
  );
  await userEvent.click(
    await screen.findByRole('menuitemradio', { name: 'Member' }),
  );
};

const actOnInvite = async (action: string) => {
  await userEvent.click(
    screen.getByRole('button', { name: 'Actions for jordan.lee@acme.dev' }),
  );
  await userEvent.click(await screen.findByRole('menuitem', { name: action }));
};

beforeEach(() => {
  workspace.mockReturnValue({
    id: 'ws_1',
    slug: 'acme',
    role: 'owner',
    teams: [PLATFORM, GROWTH],
  });
  members.mockReturnValue([
    member({}),
    member({
      id: 'user_2',
      name: 'Priya Nair',
      email: 'priya.nair@acme.dev',
      role: 'admin',
      teams: [GROWTH],
      assignableRoles: ['owner', 'member'],
    }),
    member({
      id: 'user_3',
      name: 'Maya Chen',
      email: 'maya.chen@acme.dev',
      role: 'member',
      teams: [PLATFORM],
      assignableRoles: ['admin'],
      mayBeSuspended: true,
    }),
    member({
      id: 'user_4',
      name: 'Lena Park',
      email: 'lena.park@acme.dev',
      role: 'member',
      teams: [],
      assignableRoles: ['owner', 'admin'],
    }),
  ]);
  invites.mockReturnValue([pendingInvite()]);
  tokens.mockReturnValue([]);
  trusts.mockReturnValue([]);
  listFailing.mockReturnValue(false);
  membersFailing.mockReturnValue(false);
  changing.mockReturnValue('idle');
  ending.mockReturnValue('idle');
  resending.mockReturnValue('idle');
  revoking.mockReturnValue('idle');
  for (const each of [
    refetchMembers,
    refetchTokens,
    requestedMembers,
    changeRole,
    endAccess,
    unsuspend,
    leave,
    resend,
    revoke,
  ]) {
    each.mockReset();
  }
});

describe('WorkspaceMembers', () => {
  it('lists everyone with their address, teams and role', () => {
    showing();

    const list = membersList();

    expect(
      screen.getByRole('heading', { name: 'Members' }),
    ).toBeInTheDocument();
    expect(within(list).getByText('Maya Chen')).toHaveAccessibleDescription(
      'Email: maya.chen@acme.dev. Role: Member. Teams: Platform.',
    );
    expect(within(list).getByText('Lena Park')).toHaveAccessibleDescription(
      'Email: lena.park@acme.dev. Role: Member.',
    );
    expect(within(list).queryByText('Member')).not.toBeInTheDocument();
    expect(within(list).getByText('Owner')).toBeInTheDocument();
    expect(within(list).getByText('Admin')).toBeInTheDocument();
  });

  it('lists the pending invites with their role, teams, sender and expiry', () => {
    showing();

    const list = invitesList();

    expect(
      screen.getByRole('heading', { name: 'Pending invites' }),
    ).toBeInTheDocument();
    expect(
      within(list).getByText('jordan.lee@acme.dev'),
    ).toHaveAccessibleDescription(
      /^Expires: .+\. Invited by: Sam Rivera\. Role: Member\. Teams: Platform\.$/,
    );
    expect(within(list).queryByText('Member')).not.toBeInTheDocument();
  });

  it('says in the row that an invite has expired', () => {
    invites.mockReturnValue([
      pendingInvite({ expiresAt: '2020-01-01T00:00:00.000Z' }),
    ]);
    showing();

    expect(within(invitesList()).getByText('Expired')).toBeInTheDocument();
  });

  it('says who sent an invite only while their account exists', () => {
    invites.mockReturnValue([pendingInvite({ invitedBy: null })]);
    showing();

    expect(
      within(invitesList()).getByText('jordan.lee@acme.dev'),
    ).toHaveAccessibleDescription(
      /^Expires: [^.]+\. Role: Member\. Teams: Platform\.$/,
    );
  });

  it('leaves the pending invites out while nobody is invited', () => {
    invites.mockReturnValue([]);
    showing();

    expect(
      screen.queryByRole('heading', { name: /Pending invites/ }),
    ).not.toBeInTheDocument();
  });

  it('shows only the role filtered for, without the invites', () => {
    showing('/w/acme/settings/members?show=member');

    const list = membersList();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Members' }),
    ).toBeInTheDocument();
    expect(within(list).getByText('Maya Chen')).toBeInTheDocument();
    expect(within(list).queryByText('Sam Rivera')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('list', { name: 'Pending invites' }),
    ).not.toBeInTheDocument();
  });

  it('shows only the pending invites when they are filtered for', () => {
    showing('/w/acme/settings/members?show=invited');

    expect(
      screen.queryByRole('list', { name: 'Members' }),
    ).not.toBeInTheDocument();
    expect(
      within(invitesList()).getByText('jordan.lee@acme.dev'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Invite people' }),
    ).toBeInTheDocument();
  });

  it('says no pending invites when they are filtered for and there are none', () => {
    invites.mockReturnValue([]);
    showing('/w/acme/settings/members?show=invited');

    expect(screen.getByText('No pending invites.')).toBeInTheDocument();
  });

  it('says no one matches a role nobody has', () => {
    members.mockReturnValue([member({})]);
    showing('/w/acme/settings/members?show=admin');

    expect(
      screen.getByText('No matching admins. Clear the filter to see everyone.'),
    ).toBeInTheDocument();
  });

  it('filters from the filter menu into the address', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Filter members' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show: Everyone' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Admins' }),
    );

    expect(screen.getByTestId('where')).toHaveTextContent('?show=admin');
    expect(screen.getByRole('heading', { name: 'Admins' })).toBeInTheDocument();
  });

  it('changes a member’s role to an assignable role', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Maya Chen' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Change role' }),
    );
    const offered = await screen.findAllByRole('menuitemradio');

    expect(offered.map((each) => each.textContent)).toEqual([
      'Admin',
      'Member',
    ]);

    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Admin' }));

    expect(changeRole).toHaveBeenCalledWith({
      userId: 'user_3',
      role: 'admin',
    });
  });

  it('suspends a member once the owner confirms', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Maya Chen' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Suspend' }),
    );
    const dialog = await screen.findByRole('dialog');

    expect(
      within(dialog).getByRole('heading', { name: 'Suspend Maya Chen?' }),
    ).toBeInTheDocument();
    expect(endAccess).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Suspend' }),
    );

    expect(endAccess).toHaveBeenCalledWith(
      {
        userId: 'user_3',
        name: 'Maya Chen',
        change: 'suspend',
        changed: false,
        revoke: { tokens: [], invites: [] },
        unrevoked: { tokens: [], invites: [] },
        keep: new Set(),
      },
      expect.anything(),
    );
  });

  it('lists the tokens and trusts the member created that still work, with the tokens ticked', async () => {
    tokens.mockReturnValue([
      token('terraform', {
        description: 'Applies acme/infra from CI',
        scopes: ['configure', 'secrets'],
      }),
      token('reports'),
      token('run-out', { expiresAt: '2026-05-02T09:00:00.000Z' }),
      token('someone-elses', { issuedBy: 'user_1' }),
    ]);
    trusts.mockReturnValue([trust('github-main'), trust('other', 'user_1')]);
    showing();
    const dialog = await askToSuspendMaya();

    expect(
      dialog.getByRole('list', {
        name: 'Maya Chen created 2 active tokens',
      }),
    ).toBeInTheDocument();
    expect(
      dialog.getByRole('checkbox', { name: 'Revoke terraform' }),
    ).toHaveAccessibleDescription(
      /^Applies acme\/infra from CI Configure, Secrets · Created May 1.* · No expiry$/,
    );
    expect(
      dialog.getByText(
        /Revoking a CI token stops CI until you provide a replacement\. Revocation is permanent\./,
      ),
    ).toBeInTheDocument();
    expect(
      dialog.getAllByRole('checkbox').map((each) => each.ariaChecked),
    ).toEqual(['true', 'true']);
    expect(
      within(
        dialog.getByRole('list', { name: 'Maya Chen created 1 OIDC trust' }),
      ).getByText('github-main'),
    ).toBeInTheDocument();
    expect(dialog.queryByText('run-out')).not.toBeInTheDocument();
    expect(dialog.queryByText('someone-elses')).not.toBeInTheDocument();

    await userEvent.click(
      dialog.getByRole('checkbox', { name: 'Revoke reports' }),
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );

    expect(endAccess).toHaveBeenCalledWith(
      {
        userId: 'user_3',
        name: 'Maya Chen',
        change: 'suspend',
        changed: false,
        revoke: {
          tokens: [expect.objectContaining({ id: 'token_terraform' })],
          invites: [],
        },
        unrevoked: { tokens: [], invites: [] },
        keep: new Set(['token_reports', 'trust_github-main']),
      },
      expect.anything(),
    );
  });

  it('says which token still works once the member is suspended, and tries it again', async () => {
    tokens.mockReturnValue([token('terraform')]);
    answering({ tokens: [token('terraform', { version: 2 })] });
    showing();
    const dialog = await askToSuspendMaya();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );

    expect(dialog.getByRole('alert')).toHaveTextContent(
      'Maya Chen is suspended, but terraform still works. Try again.',
    );
    expect(dialog.getByRole('alert')).toHaveFocus();
    expect(
      dialog.getByRole('heading', { name: 'Maya Chen is suspended' }),
    ).toBeInTheDocument();

    answering({});
    await userEvent.click(
      dialog.getByRole('button', { name: 'Revoke 1 token' }),
    );

    expect(endAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changed: true,
        revoke: {
          tokens: [expect.objectContaining({ version: 2 })],
          invites: [],
        },
      }),
      expect.anything(),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('ticks the admin invites the member sent, and revokes only those ticked', async () => {
    const from = (id: string, name: string) => ({ id, name, image: null });
    invites.mockReturnValue([
      pendingInvite({
        id: 'invite_ravi',
        email: 'ravi.shah@acme.dev',
        role: 'admin',
        invitedBy: from('user_3', 'Maya Chen'),
      }),
      pendingInvite({
        id: 'invite_kim',
        email: 'kim.ortiz@acme.dev',
        invitedBy: from('user_3', 'Maya Chen'),
      }),
      pendingInvite({ invitedBy: from('user_1', 'Sam Rivera') }),
    ]);
    showing();
    const dialog = await askToSuspendMaya();
    const list = within(
      dialog.getByRole('list', { name: 'Maya Chen sent 2 open invites' }),
    );

    expect(
      list.getAllByRole('checkbox').map((each) => each.ariaChecked),
    ).toEqual(['true', 'false']);
    expect(
      list.getByRole('checkbox', { name: 'Revoke ravi.shah@acme.dev' }),
    ).toHaveAccessibleDescription('Admin');

    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 invite' }),
    );

    expect(endAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        revoke: {
          tokens: [],
          invites: [expect.objectContaining({ id: 'invite_ravi' })],
        },
        keep: new Set(['invite_kim']),
      }),
      expect.anything(),
    );
  });

  it('keeps an admin invite that is unticked, and revokes a member invite that is ticked', async () => {
    const invitedBy = { id: 'user_3', name: 'Maya Chen', image: null };
    invites.mockReturnValue([
      pendingInvite({
        id: 'invite_ravi',
        email: 'ravi.shah@acme.dev',
        role: 'admin',
        invitedBy,
      }),
      pendingInvite({
        id: 'invite_kim',
        email: 'kim.ortiz@acme.dev',
        invitedBy,
      }),
    ]);
    showing();
    const dialog = await askToSuspendMaya();

    await userEvent.click(
      dialog.getByRole('checkbox', { name: 'Revoke ravi.shah@acme.dev' }),
    );
    expect(dialog.getByRole('button', { name: 'Suspend' })).toBeEnabled();
    await userEvent.click(
      dialog.getByRole('checkbox', { name: 'Revoke kim.ortiz@acme.dev' }),
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 invite' }),
    );

    expect(endAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        revoke: {
          tokens: [],
          invites: [expect.objectContaining({ id: 'invite_kim' })],
        },
        keep: new Set(['invite_ravi']),
      }),
      expect.anything(),
    );
  });

  it('says which invite still works once the member is suspended, and tries it again', async () => {
    const sent = pendingInvite({
      invitedBy: { id: 'user_3', name: 'Maya Chen', image: null },
    });
    invites.mockReturnValue([sent]);
    answering({ invites: [sent] });
    showing();
    const dialog = await askToSuspendMaya();
    await userEvent.click(
      dialog.getByRole('checkbox', { name: 'Revoke jordan.lee@acme.dev' }),
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 invite' }),
    );

    expect(dialog.getByRole('alert')).toHaveTextContent(
      'Maya Chen is suspended, but the invite to jordan.lee@acme.dev still works. Try again.',
    );

    answering({});
    await userEvent.click(
      dialog.getByRole('button', { name: 'Revoke 1 invite' }),
    );

    expect(endAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changed: true,
        revoke: { tokens: [], invites: [sent] },
      }),
      expect.anything(),
    );
  });

  it('counts the trusts seen in an earlier round as known', async () => {
    tokens.mockReturnValue([token('terraform')]);
    trusts.mockReturnValue([trust('github-main')]);
    answering({
      tokens: [token('terraform', { version: 2 })],
      trusts: [trust('made-meanwhile')],
    });
    showing();
    const dialog = await askToSuspendMaya();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );
    expect(dialog.getByRole('alert')).toHaveTextContent(
      'a new OIDC trust was created: made-meanwhile. Check it.',
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Revoke 1 token' }),
    );

    expect(endAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({
        keep: new Set(['trust_github-main', 'trust_made-meanwhile']),
      }),
      expect.anything(),
    );
  });

  it('cannot be closed while it works, so a token that stays is told', async () => {
    tokens.mockReturnValue([token('terraform')]);
    ending.mockReturnValue('pending');
    showing();
    const dialog = await askToSuspendMaya();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );

    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(
      dialog.queryByRole('button', { name: 'Close' }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('still suspends when the tokens cannot be listed, and checks them again when asked', async () => {
    tokens.mockReturnValue(undefined);
    listFailing.mockReturnValue(true);
    showing();
    const dialog = await askToSuspendMaya();

    expect(dialog.getByText('Couldn’t check tokens.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Suspend' })).toBeEnabled();

    await userEvent.click(dialog.getByRole('button', { name: 'Check again' }));
    expect(refetchTokens).toHaveBeenCalledTimes(1);
    expect(endAccess).not.toHaveBeenCalled();
  });

  it('checks again after the change without revoking anything', async () => {
    tokens.mockReturnValue([token('terraform')]);
    answering({
      tokens: [token('terraform')],
      unread: { tokens: true, trusts: false, invites: false },
    });
    showing();
    const dialog = await askToSuspendMaya();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Suspend and revoke 1 token' }),
    );
    expect(dialog.getByRole('alert')).toHaveTextContent(
      'terraform may still work',
    );
    expect(
      dialog.getByRole('list', {
        name: 'Maya Chen created 1 token that may still work',
      }),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Check again' }));

    expect(endAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({
        changed: true,
        revoke: { tokens: [], invites: [] },
        unrevoked: {
          tokens: [expect.objectContaining({ id: 'token_terraform' })],
          invites: [],
        },
      }),
      expect.anything(),
    );
  });

  it('asks about the tokens of an admin before making them a member', async () => {
    tokens.mockReturnValue([token('terraform', { issuedBy: 'user_2' })]);
    showing();
    await makeMember('Priya Nair');
    const dialog = within(await screen.findByRole('dialog'));

    expect(
      dialog.getByRole('heading', { name: 'Make Priya Nair a member?' }),
    ).toBeInTheDocument();

    await userEvent.click(
      dialog.getByRole('button', { name: 'Change role and revoke 1 token' }),
    );

    expect(changeRole).not.toHaveBeenCalled();
    expect(endAccess).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user_2', change: 'make-member' }),
      expect.anything(),
    );
  });

  it.each([
    ['owner', 'Only another owner can restore your role.'],
    ['admin', 'Only another admin or an owner can restore your role.'],
  ])('tells an %s who lowers their own role that %s', async (role, back) => {
    members.mockReturnValue([
      member({ role, assignableRoles: ['member'], mayLeave: true }),
    ]);
    showing();
    await makeMember('Sam Rivera');
    const dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent(
      `You’ll lose permission to change workspace settings. Questions waiting for you in teams you’re not on go to those teams. ${back} Your tokens, OIDC trusts and invites remain active.`,
    );
    expect(changeRole).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Change role' }),
    );

    expect(changeRole).toHaveBeenCalledWith(
      { userId: 'user_1', role: 'member' },
      expect.anything(),
    );
  });

  it.each([
    [
      'owner',
      'Another owner can restore your access. Your tokens, OIDC trusts and invites',
    ],
    [
      'admin',
      'An admin or owner can restore your access. Your tokens, OIDC trusts and invites',
    ],
    ['member', 'An admin or owner can restore your access.Cancel'],
  ])('tells a leaving %s that %s', async (role, told) => {
    members.mockReturnValue([member({ role, mayLeave: true })]);
    showing();
    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Sam Rivera' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Leave workspace' }),
    );

    expect(await screen.findByRole('dialog')).toHaveTextContent(told);
  });

  it('suspends nobody when the owner cancels', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Maya Chen' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Suspend' }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );

    expect(endAccess).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('offers to suspend only a member who may be suspended', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Priya Nair' }),
    );

    expect(
      await screen.findByRole('menuitem', { name: 'Change role' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'Suspend' }),
    ).not.toBeInTheDocument();
  });

  it('marks a suspended member, and offers to unsuspend them', async () => {
    members.mockReturnValue([
      member({}),
      member({
        id: 'user_3',
        name: 'Maya Chen',
        email: 'maya.chen@acme.dev',
        role: 'member',
        suspendedAt: '2026-11-01T09:00:00.000Z',
        mayBeUnsuspended: true,
      }),
    ]);
    showing();

    expect(within(suspendedList()).getByText('Maya Chen')).toBeInTheDocument();
    expect(
      within(membersList()).queryByText('Maya Chen'),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Maya Chen' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Unsuspend' }),
    );
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Unsuspend' }),
    );

    expect(unsuspend).toHaveBeenCalledWith('user_3', expect.anything());
  });

  it('lists suspended members in their own section, apart from the members', () => {
    members.mockReturnValue([
      member({}),
      member({
        id: 'user_3',
        name: 'Maya Chen',
        email: 'maya.chen@acme.dev',
        role: 'member',
        suspendedAt: '2026-11-01T09:00:00.000Z',
      }),
    ]);
    showing();

    expect(
      screen.getByRole('heading', { name: 'Suspended' }),
    ).toBeInTheDocument();
    expect(within(suspendedList()).getByText('Maya Chen')).toBeInTheDocument();
    expect(
      within(suspendedList()).queryByText('Sam Rivera'),
    ).not.toBeInTheDocument();
  });

  it('shows no Suspended section when nobody is suspended', () => {
    showing();

    expect(
      screen.queryByRole('list', { name: 'Suspended' }),
    ).not.toBeInTheDocument();
  });

  it('lets the signed-in member leave, and goes to the start once they have', async () => {
    members.mockReturnValue([member({ mayLeave: true })]);
    leave.mockImplementation((_: unknown, options: { onSuccess: () => void }) =>
      options.onSuccess(),
    );
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Sam Rivera' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Leave workspace' }),
    );
    const dialog = await screen.findByRole('dialog');

    expect(
      within(dialog).getByRole('heading', { name: 'Leave this workspace?' }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Leave workspace' }),
    );

    expect(leave).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('the start')).toBeInTheDocument();
  });

  it('offers no actions for a member whose role may not be changed', () => {
    showing();

    expect(
      screen.queryByRole('button', { name: 'Actions for Sam Rivera' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the member actions after a failed role change, with no inline error', () => {
    changing.mockReturnValue('failed');
    members.mockReturnValue([
      member({ id: 'user_3', name: 'Maya Chen', assignableRoles: ['admin'] }),
    ]);
    showing();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Actions for Maya Chen' }),
    ).toBeEnabled();
  });

  it('sends an invite again', async () => {
    showing();

    await actOnInvite('Resend invite');

    expect(resend).toHaveBeenCalledWith('invite_1');
  });

  it('says an invite was resent', () => {
    resending.mockReturnValue('done');
    showing();

    expect(within(invitesList()).getByRole('status')).toHaveTextContent(
      'Resent',
    );
  });

  it('resends an invite again after a failed resend, with no inline error', async () => {
    resending.mockReturnValue('failed');
    showing();

    expect(within(invitesList()).queryByRole('alert')).not.toBeInTheDocument();
    await actOnInvite('Resend invite');
    expect(resend).toHaveBeenCalledWith('invite_1');
  });

  it('revokes an invite', async () => {
    showing();

    await actOnInvite('Revoke invite');

    expect(revoke).toHaveBeenCalledWith('invite_1');
  });

  it('revokes an invite again after a failed revoke, with no inline error', async () => {
    revoking.mockReturnValue('failed');
    showing();

    expect(within(invitesList()).queryByRole('alert')).not.toBeInTheDocument();
    await actOnInvite('Revoke invite');
    expect(revoke).toHaveBeenCalledWith('invite_1');
  });

  it('opens the invite dialog', async () => {
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Invite people' }),
    );

    expect(
      within(await screen.findByRole('dialog')).getByRole('heading', {
        name: 'Invite people',
      }),
    ).toBeInTheDocument();
  });

  it('sends somebody who is not an admin back to the workspace, unread', () => {
    workspace.mockReturnValue({
      id: 'ws_1',
      slug: 'acme',
      role: 'member',
      teams: [],
    });
    showing();

    expect(screen.getByText('the workspace')).toBeInTheDocument();
    expect(requestedMembers).not.toHaveBeenCalledWith('acme');
  });

  it('shows the members while they load, and pending invites only once there are some', () => {
    members.mockReturnValue(undefined);
    invites.mockReturnValue(undefined);
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading members' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('status', { name: 'Loading pending invites' }),
    ).toBeNull();
  });

  it('says the members could not be loaded, and tries again on request', async () => {
    members.mockReturnValue(undefined);
    membersFailing.mockReturnValue(true);
    showing();

    expect(within(membersList()).getByRole('alert')).toHaveTextContent(
      'Couldn’t load members.',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetchMembers).toHaveBeenCalled();
  });
});
