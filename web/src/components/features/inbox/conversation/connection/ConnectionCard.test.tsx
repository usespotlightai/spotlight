import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectionCard } from '@/components/features/inbox/conversation/connection/ConnectionCard';
import type { InboxConnectionResponseDto } from '@/lib/api';

const connect = vi.fn();

const OFFER = {
  integration: 'linear',
  name: 'Linear',
  owner: 'person',
  changedBy: 'Bob',
  changedAt: '2026-10-05T12:00:00.000Z',
  servers: [{ origin: 'https://api.linear.app', added: false }],
  authorizeUrl: 'https://linear.app/oauth/authorize',
  tokenUrl: 'https://api.linear.app/oauth/token',
  tokenUrlAdded: false,
  scopes: ['read'],
};

const AGREED = {
  servers: ['https://api.linear.app'],
  tokenUrl: 'https://api.linear.app/oauth/token',
};

vi.mock('@/hooks/api/useConnectionOffer', () => ({
  useConnectionOffer: () => ({
    data: OFFER,
    isFetching: false,
    isError: false,
  }),
}));

vi.mock('@/hooks/api/useConnectIntegration', () => ({
  useConnectIntegration: () => ({
    mutate: connect,
    isPending: false,
    isError: false,
  }),
}));

const ASKED: InboxConnectionResponseDto = {
  integration: 'linear',
  integrationName: 'Linear',
  personId: 'user_maya',
  personName: 'Maya Chen',
  met: false,
  newHost: null,
};

const showing = (
  connection: InboxConnectionResponseDto,
  viewer: string | null,
  outdated = false,
) =>
  render(
    <MemoryRouter initialEntries={['/w/acme/inbox/task_comment:0']}>
      <ConnectionCard
        connection={connection}
        teamId="team_1"
        viewer={viewer}
        outdated={outdated}
      />
    </MemoryRouter>,
  );

const sentence = (text: string) =>
  screen.getByText(
    (_, element) => element?.tagName === 'P' && element.textContent === text,
  );

beforeEach(() => {
  connect.mockClear();
});

describe('ConnectionCard', () => {
  it('lets the person asked connect, returning to this item', async () => {
    showing(ASKED, 'user_maya');

    expect(
      screen.getByRole('heading', { name: 'Connect Linear?' }),
    ).toBeInTheDocument();
    expect(
      sentence('If you connect your Linear account, the run carries on.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(connect).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Continue to Linear' }),
    );

    expect(connect).toHaveBeenCalledWith({
      integration: 'linear',
      actsAs: 'requester',
      returnTo: '/w/acme/inbox/task_comment:0',
      agreed: AGREED,
    });
  });

  it('says which host a change added, and asks to connect again', async () => {
    const changed = { ...ASKED, newHost: 'files.example.com' };
    const { unmount } = showing(changed, 'user_maya');

    expect(
      screen.getByRole('heading', { name: 'Connect Linear again?' }),
    ).toBeInTheDocument();
    expect(
      sentence(
        'A change to Linear added files.example.com. If you connect again, the run carries on.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Connect again' }),
    );
    expect(
      screen.getByRole('dialog', {
        name: 'Connect your Linear account again?',
      }),
    ).toBeInTheDocument();

    unmount();
    showing(changed, 'user_sam');

    expect(
      sentence(
        'A change to Linear added files.example.com. The run is waiting for Maya Chen to connect again.',
      ),
    ).toBeInTheDocument();
  });

  it('shows anyone else whom it waits on, with nothing to press', () => {
    showing(ASKED, 'user_sam');

    expect(
      sentence('The run is waiting for Maya Chen to connect Linear.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
  });

  it('says the connection was made once it was', () => {
    showing({ ...ASKED, met: true }, 'user_sam');

    expect(
      screen.getByRole('heading', { name: 'Connected Linear' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
  });

  it('says a connection no longer applies once the run asked for something newer', () => {
    showing(ASKED, 'user_maya', true);

    expect(
      screen.getByRole('heading', { name: 'No longer applies' }),
    ).toBeInTheDocument();
    expect(
      sentence('The run asked you to connect Linear.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
  });
});
