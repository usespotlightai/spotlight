import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type SessionUser, useSession } from '@/hooks/api/useSession';
import { partial } from '@/test/partial';
import { quietBrowser } from '@/test/signed-in';

import App from './App';

vi.mock('@/hooks/api/useSession', () => ({ useSession: vi.fn() }));
vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: {
      id: 'ws_1',
      name: 'Acme',
      slug: 'acme',
      teams: [{ id: 'team_1', name: 'Acme' }],
    },
    isPending: false,
  }),
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [{ id: 'line_1', name: 'Default', stations: [] }],
    isPending: false,
  }),
}));
vi.mock('@/hooks/useCommandSections', () => ({
  useCommandSections: () => [],
}));
vi.mock('@/hooks/api/useInbox', () => ({
  inboxKeys: { forWorkspace: () => ['inbox'] },
  useInbox: () => ({ data: [] }),
  useResolvedInbox: () => ({
    data: undefined,
    more: { available: false, loading: false, load: () => {} },
  }),
}));
vi.mock('@/hooks/api/useRunners', () => ({
  runnerKeys: {
    all: ['runners'],
    forWorkspace: (slug?: string) => ['runners', slug ?? null],
  },
  useRunners: () => ({ data: { hosts: [], pools: [] } }),
}));
vi.mock('@/hooks/api/useTeamSkills', () => ({
  useTeamSkills: () => ({
    data: { repository: 'acme/config', skills: [] },
    isPending: false,
    isError: false,
  }),
}));
vi.mock('@/hooks/api/useWorkspaces', () => ({
  useWorkspaces: () => ({
    data: [{ id: 'ws_1', name: 'Acme', slug: 'acme' }],
    isPending: false,
  }),
}));

const mockSession = vi.mocked(useSession);

const renderAt = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );

type SessionState = ReturnType<typeof useSession>;

const signedIn = () =>
  mockSession.mockReturnValue(
    partial<SessionState>({
      data: {
        user: {
          id: 'u_dev',
          name: 'Dev Person',
          email: 'dev@example.com',
          image: null,
        } satisfies SessionUser,
      },
      isPending: false,
    }),
  );

const signedOut = () =>
  mockSession.mockReturnValue(
    partial<SessionState>({ data: null, isPending: false }),
  );

beforeEach(() => {
  mockSession.mockReset();
});

quietBrowser();

describe('routing', () => {
  it('says an unknown path has no page, with a way back, rather than open the inbox', async () => {
    signedIn();

    renderAt('/definitely-not-a-page');

    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open Spotlight' }),
    ).toHaveAttribute('href', '/');
    expect(screen.queryByText('Inbox empty')).not.toBeInTheDocument();
  });

  it('says an unknown path in a workspace has no page, and names its tab so', async () => {
    signedIn();

    renderAt('/w/acme/foo/bar');

    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open the inbox' }),
    ).toHaveAttribute('href', '/w/acme/inbox');
    expect(
      await within(screen.getByRole('navigation', { name: 'Tabs' })).findByRole(
        'button',
        { name: 'Page not found' },
      ),
    ).toBeInTheDocument();
  });

  it('opens "/" on the workspace’s inbox', async () => {
    signedIn();

    renderAt('/');

    expect(await screen.findByText('Inbox empty')).toBeInTheDocument();
  });

  it('opens the settings at the workspace’s general page', async () => {
    signedIn();

    renderAt('/w/acme/settings');

    expect(await screen.findByText('Workspace name')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'General' })[0]).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('opens a team’s settings at its general page', async () => {
    signedIn();

    renderAt('/w/acme/settings/team/team_1');

    await waitFor(async () => {
      const [, ofTeam] = await screen.findAllByRole('link', {
        name: 'General',
      });
      expect(ofTeam).toHaveAttribute('aria-current', 'page');
    });
  });

  it('opens a team’s memory at an address of its own', async () => {
    signedIn();

    renderAt('/w/acme/team/team_1/memory');

    expect(
      await screen.findByRole('link', { name: 'Memory', current: 'page' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/memory');
  });

  it('opens a team’s skills among its settings', async () => {
    signedIn();

    renderAt('/w/acme/settings/team/team_1/skills');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Skills' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Skills', current: 'page' }),
    ).toBeInTheDocument();
  });

  it('says an unknown path has no page when signed out too', async () => {
    signedOut();

    renderAt('/definitely-not-a-page');

    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('keeps the login screen reachable when signed out', async () => {
    signedOut();

    renderAt('/login');

    expect(
      await screen.findByRole('button', { name: 'Continue with GitHub' }),
    ).toBeInTheDocument();
  });
});
