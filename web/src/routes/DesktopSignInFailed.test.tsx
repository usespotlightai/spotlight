import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DesktopSignInFailed } from '@/routes/DesktopSignInFailed';

const signIn = vi.fn<(callbackURL: string) => void>();

vi.mock('@/hooks/api/useSignIn', () => ({
  useSignIn: (callbackURL: string) => ({
    mutate: () => signIn(callbackURL),
    isPending: false,
  }),
}));

const renderPage = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <DesktopSignInFailed />
    </MemoryRouter>,
  );

beforeEach(() => {
  signIn.mockReset();
});

describe('DesktopSignInFailed', () => {
  it('offers to log in again, back to where the person started', async () => {
    const user = userEvent.setup();
    renderPage('/desktop/sign-in-failed?next=%2Finvites%2Ftok');

    expect(
      screen.getByRole('heading', { name: 'Login didn’t finish' }),
    ).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    );

    expect(signIn).toHaveBeenCalledWith('/invites/tok');
  });

  it('goes back to the start instead of another site', async () => {
    const user = userEvent.setup();
    renderPage('/desktop/sign-in-failed?next=%2F%2Fevil.example.com');

    await user.click(
      screen.getByRole('button', { name: 'Continue with GitHub' }),
    );

    expect(signIn).toHaveBeenCalledWith('/');
  });
});
