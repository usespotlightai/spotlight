import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';

const updateApp = vi.fn<() => Promise<void>>();

const signOut = vi.fn();

vi.mock('@/hooks/api/useSignOut', () => ({
  useSignOut: () => ({ mutate: signOut }),
}));
vi.mock('@/lib/app-update', () => ({
  updateApp: () => updateApp(),
}));

const ada = {
  id: 'u_1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
};

const renderRow = (row: ReactElement) =>
  render(<MemoryRouter>{row}</MemoryRouter>);

beforeEach(() => {
  updateApp.mockResolvedValue();
});

describe('SidebarAccount', () => {
  it('names the person and the workspace', () => {
    renderRow(
      <SidebarAccount
        slug="acme"
        person={ada}
        workspaceName="Acme"
        newer={false}
      />,
    );

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Update' }),
    ).not.toBeInTheDocument();
  });

  it('updates the app when a newer build is served', async () => {
    renderRow(
      <SidebarAccount slug="acme" person={ada} workspaceName="Acme" newer />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Update' }));

    expect(updateApp).toHaveBeenCalledOnce();
  });

  it('offers Update again when the page did not reload', async () => {
    let settle = () => {};
    updateApp.mockReturnValue(
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );
    renderRow(
      <SidebarAccount slug="acme" person={ada} workspaceName="Acme" newer />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(screen.getByRole('button', { name: 'Updating…' })).toBeDisabled();

    settle();

    expect(await screen.findByRole('button', { name: 'Update' })).toBeEnabled();
  });

  it('offers account settings, the docs and log out from the name', async () => {
    renderRow(
      <SidebarAccount
        slug="acme"
        person={ada}
        workspaceName="Acme"
        newer={false}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }));
    await screen.findByRole('menu');

    expect(
      screen.getByRole('menuitem', { name: 'Account settings' }),
    ).toHaveAttribute('href', '/w/acme/settings/account/emails');
    expect(screen.getByRole('menuitem', { name: 'Docs' })).toHaveAttribute(
      'href',
      'https://docs.usespotlight.ai',
    );

    await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

    expect(signOut).toHaveBeenCalledOnce();
  });
});
