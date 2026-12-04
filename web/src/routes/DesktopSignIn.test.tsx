import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { authClient } from '@/lib/authClient';
import { openInDesktop } from '@/lib/desktop';
import { DesktopSignIn } from '@/routes/DesktopSignIn';

const session = vi.fn<() => unknown>();
const signIn = vi.fn<(callbackURL: string) => void>();

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => session(),
}));

vi.mock('@/hooks/api/useSignIn', () => ({
  useSignIn: (callbackURL: string) => ({
    mutate: () => signIn(callbackURL),
    isPending: false,
  }),
}));

vi.mock('@/lib/authClient', () => ({ authClient: { $fetch: vi.fn() } }));

vi.mock('@/lib/desktop', () => ({ openInDesktop: vi.fn() }));

const authFetch = vi.mocked(authClient.$fetch);

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const renderPage = (path = `/desktop/sign-in?challenge=${CHALLENGE}`) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <DesktopSignIn />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const signedIn = () =>
  session.mockReturnValue({
    data: { user: { email: 'ada@example.com' } },
    isPending: false,
  });

beforeEach(() => {
  session.mockReset();
  signIn.mockReset();
  authFetch.mockReset();
  vi.mocked(openInDesktop).mockReset();
});

describe('DesktopSignIn', () => {
  it('sends a guest to GitHub at once, and back to this page', () => {
    session.mockReturnValue({ data: null, isPending: false });
    renderPage();

    expect(signIn).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledWith(
      `/desktop/sign-in?challenge=${CHALLENGE}`,
    );
    expect(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeVisible();
  });

  it('does not send a guest to GitHub again after GitHub sent back an error', () => {
    session.mockReturnValue({ data: null, isPending: false });
    renderPage(`/desktop/sign-in?challenge=${CHALLENGE}&error=access_denied`);

    expect(signIn).not.toHaveBeenCalled();
  });

  it('opens the app with a code for the challenge as soon as the person is logged in', async () => {
    signedIn();
    authFetch.mockResolvedValue({ data: { code: 'abc' }, error: null });
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Opened the Spotlight app' }),
    ).toBeVisible();
    expect(authFetch).toHaveBeenCalledOnce();
    expect(authFetch).toHaveBeenCalledWith('/desktop/code', {
      method: 'POST',
      body: { challenge: CHALLENGE },
    });
    expect(openInDesktop).toHaveBeenCalledWith(
      'spotlight://signed-in?code=abc',
    );
    expect(screen.getByText(/Logged in as ada@example.com/)).toBeVisible();

    await user.click(
      screen.getByRole('button', { name: 'Open the app again' }),
    );

    expect(openInDesktop).toHaveBeenCalledTimes(2);
  });

  it('asks to start again from the app when no code can be made', async () => {
    signedIn();
    authFetch.mockResolvedValue({ data: null, error: { status: 400 } });
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Login didn’t finish' }),
    ).toBeVisible();
    expect(openInDesktop).not.toHaveBeenCalled();
  });

  it('says the link does not work without a challenge', () => {
    signedIn();
    renderPage('/desktop/sign-in');

    expect(
      screen.getByRole('heading', { name: 'Link doesn’t work' }),
    ).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
