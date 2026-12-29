import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AcceptInvite } from '@/routes/AcceptInvite';

const invite = vi.fn<(...args: unknown[]) => unknown>();
const session = vi.fn<(...args: unknown[]) => unknown>();
const accept =
  vi.fn<
    (input: unknown, options: { onSuccess: (data?: unknown) => void }) => void
  >();
const signIn = vi.fn<(...args: unknown[]) => unknown>();
const navigate = vi.fn();
const refetch = vi.fn();

vi.mock('@/hooks/api/useInvite', () => ({
  useInvite: (...args: unknown[]) => invite(...args),
}));

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => session(),
}));

vi.mock('@/hooks/api/useAcceptInvite', () => ({
  useAcceptInvite: () => ({
    mutate: accept,
    isPending: false,
  }),
}));

vi.mock('@/hooks/api/useSignIn', () => ({
  useSignIn: (callbackURL: string) => ({
    mutate: () => signIn(callbackURL),
    isPending: false,
  }),
}));

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));

const showing = () =>
  render(
    <MemoryRouter initialEntries={['/invites/tok-123']}>
      <Routes>
        <Route path="/invites/:token" element={<AcceptInvite />} />
      </Routes>
    </MemoryRouter>,
  );

const preview = (over: Record<string, unknown> = {}) => ({
  data: {
    viewerIsInvitee: true,
    workspaceName: 'Acme',
    invitedBy: 'Leon Liang',
    role: 'member',
    teamNames: ['Platform'],
    status: 'pending',
    ...over,
  },
  isPending: false,
  errorUpdateCount: 0,
  isFetching: false,
  refetch,
});

beforeEach(() => {
  invite.mockReturnValue(preview());
  session.mockReturnValue({ data: null, isPending: false });
  accept.mockReset();
  signIn.mockReset();
  navigate.mockReset();
  refetch.mockReset();
});

describe('AcceptInvite', () => {
  it('says who sent the invite, to which workspace, and as what', () => {
    showing();

    expect(
      screen.getByRole('heading', {
        name: 'Leon Liang invited you to Acme',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('You’ll join as a member of the Platform team.'),
    ).toBeInTheDocument();
  });

  it('says someone who has left sent it, where their account is gone', () => {
    invite.mockReturnValue(preview({ invitedBy: null }));
    showing();

    expect(
      screen.getByRole('heading', {
        name: 'Someone who has left invited you to Acme',
      }),
    ).toBeInTheDocument();
  });

  it('names every team an invitation joins', () => {
    invite.mockReturnValue(
      preview({ teamNames: ['Platform', 'Growth', 'Mobile'] }),
    );
    showing();

    expect(
      screen.getByText(
        'You’ll join as a member of the Platform, Growth and Mobile teams.',
      ),
    ).toBeInTheDocument();
  });

  it('says an admin invitation onto no team joins the workspace only', () => {
    invite.mockReturnValue(preview({ role: 'admin', teamNames: [] }));
    showing();

    expect(
      screen.getByText('You’ll join Spotlight as a workspace admin.'),
    ).toBeInTheDocument();
  });

  it('tells somebody signed out to sign in with GitHub', async () => {
    invite.mockReturnValue(preview({ viewerIsInvitee: null }));
    showing();

    expect(
      screen.queryByRole('button', { name: 'Accept invitation' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    );

    expect(signIn).toHaveBeenCalledWith('/invites/tok-123');
  });

  it('asks to sign in again once the server sees nobody signed in', () => {
    invite.mockReturnValue(preview({ viewerIsInvitee: null }));
    session.mockReturnValue({
      data: { user: { id: 'user_ada', email: 'ada@example.com' } },
      isPending: false,
    });
    showing();

    expect(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Accept invitation' }),
    ).not.toBeInTheDocument();
  });

  it('reads the invitation for the account that is signed in', () => {
    session.mockReturnValue({
      data: { user: { id: 'user_ada', email: 'ada@example.com' } },
      isPending: false,
    });
    showing();

    expect(invite).toHaveBeenLastCalledWith('tok-123', 'user_ada');
  });

  it('takes the invitation up and lands in the workspace’s inbox', async () => {
    session.mockReturnValue({
      data: { user: { email: 'ada@example.com' } },
      isPending: false,
    });
    accept.mockImplementation((_, { onSuccess }) =>
      onSuccess({ workspaceSlug: 'acme' }),
    );
    showing();

    await userEvent.click(
      screen.getByRole('button', { name: 'Accept invitation' }),
    );

    expect(navigate).toHaveBeenCalledWith('/w/acme/inbox', {
      replace: true,
    });
  });

  it('does not let somebody signed in as anybody else accept', () => {
    invite.mockReturnValue(preview({ viewerIsInvitee: false }));
    session.mockReturnValue({
      data: { user: { email: 'grace@example.com' } },
      isPending: false,
    });
    showing();

    expect(
      screen.queryByRole('button', { name: 'Accept invitation' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'This invitation isn’t for grace@example.com. Sign in with the invited address.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ['accepted', 'This invitation has already been accepted.'],
    ['revoked', 'This invitation is revoked.'],
    ['expired', 'This invitation has expired. Request a new one.'],
  ])('says an invitation that is %s is no longer open', (status, text) => {
    invite.mockReturnValue(preview({ status }));
    session.mockReturnValue({
      data: { user: { email: 'ada@example.com' } },
      isPending: false,
    });
    showing();

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Accept invitation' }),
    ).not.toBeInTheDocument();
  });

  it('says so when the link matches no invitation', () => {
    invite.mockReturnValue({
      data: null,
      isPending: false,
      errorUpdateCount: 0,
    });
    showing();

    expect(
      screen.getByRole('heading', {
        name: 'Invitation link doesn’t work',
      }),
    ).toBeInTheDocument();
  });

  it('shows nothing while the invitation is read', () => {
    invite.mockReturnValue({
      data: undefined,
      isPending: true,
      errorUpdateCount: 0,
    });
    const { container } = showing();

    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing, and reads no invitation, while the session is read', () => {
    session.mockReturnValue({ data: null, isPending: true });
    const { container } = showing();

    expect(container).toBeEmptyDOMElement();
    expect(invite).toHaveBeenLastCalledWith(undefined, undefined);
  });

  it('says the invitation could not be loaded, and tries again on request', async () => {
    invite.mockReturnValue({
      data: undefined,
      isPending: false,
      errorUpdateCount: 1,
      isFetching: false,
      refetch,
    });
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the invitation.',
    );
    expect(
      screen.queryByRole('heading', {
        name: 'Invitation link doesn’t work',
      }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });
});
