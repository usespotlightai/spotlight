import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SidebarAccount } from '@/components/shell/layout/SidebarAccount';

const updateApp = vi.fn<() => Promise<void>>();

vi.mock('@/lib/app-update', () => ({
  updateApp: () => updateApp(),
}));

const ada = {
  id: 'u_1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
};

beforeEach(() => {
  updateApp.mockResolvedValue();
});

describe('SidebarAccount', () => {
  it('names the person and the workspace', () => {
    render(<SidebarAccount person={ada} workspaceName="Acme" newer={false} />);

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Update' }),
    ).not.toBeInTheDocument();
  });

  it('updates the app when a newer build is served', async () => {
    render(<SidebarAccount person={ada} workspaceName="Acme" newer />);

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
    render(<SidebarAccount person={ada} workspaceName="Acme" newer />);

    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(screen.getByRole('button', { name: 'Updating…' })).toBeDisabled();

    settle();

    expect(await screen.findByRole('button', { name: 'Update' })).toBeEnabled();
  });
});
