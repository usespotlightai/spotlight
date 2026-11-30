import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RequireAuth } from '@/components/shell/auth/RequireAuth';
import { RequireGuest } from '@/components/shell/auth/RequireGuest';
import { listMemberWorkspaces } from '@/lib/api';
import { authClient } from '@/lib/authClient';
import { partial } from '@/test/partial';

vi.mock('@/lib/authClient', () => ({
  authClient: { getSession: vi.fn() },
}));
vi.mock('@/lib/api', () => ({ listMemberWorkspaces: vi.fn() }));
vi.mock('@/hooks/useQueryCacheOwner', () => ({
  useQueryCacheOwnedBy: () => true,
}));

const readSession = vi.mocked(authClient.getSession);
const readWorkspaces = vi.mocked(listMemberWorkspaces);

type WorkspaceList = Awaited<ReturnType<typeof listMemberWorkspaces>>;
type Workspace = NonNullable<WorkspaceList['data']>[number];

const WORKSPACES = partial<WorkspaceList>({
  data: [partial<Workspace>({ id: 'ws_1', name: 'Acme', slug: 'acme' })],
});

// What the API client throws when the proxy answers for the API.
const gatewayError = () =>
  Object.assign(new Error('Service Unavailable'), {
    sentRequest: { method: 'GET', path: '/api/workspaces', status: 503 },
  });

// What better-auth's client hands back, including answers its types rule out.
const answer = (
  data: unknown,
  error: unknown = null,
): { data: unknown; error: unknown } => ({ data, error });

const SESSION = {
  user: { id: 'user_1', name: 'Sam', email: 'sam@example.com', image: null },
};
const SIGNED_OUT = answer(null, { status: 401, statusText: 'Unauthorized' });
const BAD_GATEWAY = answer(null, { status: 502, statusText: 'Bad Gateway' });
const SPA_PAGE = answer('<!doctype html><html><body></body></html>');

const CANT_REACH = /can’t reach its server/i;

const open = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<RequireGuest />}>
            <Route path="/login" element={<p>login screen</p>} />
          </Route>
          <Route element={<RequireAuth />}>
            <Route path="/" element={<p>protected page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  readSession.mockReset();
  readWorkspaces.mockReset();
  readWorkspaces.mockResolvedValue(WORKSPACES);
});

describe('reading the session during an API outage (QA R5-37)', () => {
  it('sends a person the API says is signed out to sign in', async () => {
    readSession.mockResolvedValue(SIGNED_OUT);

    open('/');

    expect(await screen.findByText('login screen')).toBeInTheDocument();
  });

  it.each([
    ['a gateway error', BAD_GATEWAY],
    ['the app page in the API’s place', SPA_PAGE],
  ])(
    'says the server is unreachable on %s instead of asking to sign in',
    async (_, outage) => {
      readSession.mockResolvedValue(outage);

      open('/');

      expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
      expect(screen.queryByText('login screen')).not.toBeInTheDocument();
    },
  );

  it('says the server is unreachable when the request fails outright', async () => {
    readSession.mockRejectedValue(new TypeError('Failed to fetch'));

    open('/');

    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
    expect(screen.queryByText('login screen')).not.toBeInTheDocument();
  });

  it('shows the page on its own once the API answers again', async () => {
    readSession
      .mockResolvedValueOnce(BAD_GATEWAY)
      .mockResolvedValue(answer(SESSION));

    open('/');

    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
    expect(
      await screen.findByText('protected page', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(CANT_REACH)).not.toBeInTheDocument();
  });

  it('tries again at once on request', async () => {
    readSession
      .mockResolvedValueOnce(SPA_PAGE)
      .mockResolvedValue(answer(SESSION));

    open('/');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try now' }),
    );

    expect(await screen.findByText('protected page')).toBeInTheDocument();
  });

  it('does not offer sign-in on the login page while the API is down', async () => {
    readSession.mockResolvedValue(BAD_GATEWAY);

    open('/login');

    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
    expect(screen.queryByText('login screen')).not.toBeInTheDocument();
  });

  it('says the server is unreachable, not blank, when the session is known but the workspaces are not', async () => {
    readSession.mockResolvedValue(answer(SESSION));
    readWorkspaces
      .mockRejectedValueOnce(gatewayError())
      .mockResolvedValue(WORKSPACES);

    open('/');

    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
    expect(screen.queryByText('protected page')).not.toBeInTheDocument();
    expect(
      await screen.findByText('protected page', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it('keeps trying past the usual retries while the workspaces are unreachable', async () => {
    readSession.mockResolvedValue(answer(SESSION));
    readWorkspaces.mockRejectedValue(gatewayError());

    open('/');

    expect(await screen.findByText(CANT_REACH)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(readWorkspaces.mock.calls.length).toBeGreaterThan(2);
    expect(screen.getByText(CANT_REACH)).toBeInTheDocument();
  }, 8000);
});
