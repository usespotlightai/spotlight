import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectDialog } from '@/components/shared/ConnectDialog';

const connect = vi.fn();
const failed = vi.fn<() => Error | null>();
const offer = vi.fn<() => object>();

vi.mock('@/hooks/api/useConnectIntegration', () => ({
  useConnectIntegration: () => ({
    mutate: connect,
    reset: vi.fn(),
    isPending: false,
    isError: failed() !== null,
    error: failed(),
  }),
}));

vi.mock('@/hooks/api/useConnectionOffer', () => ({
  useConnectionOffer: () => offer(),
}));

const OFFER = {
  integration: 'linear',
  name: 'Linear',
  owner: 'person',
  changedBy: 'Bob',
  changedAt: '2026-10-05T12:00:00.000Z',
  servers: [
    { origin: 'https://api.linear.app', added: false },
    { origin: 'https://files.example.com', added: true },
  ],
  authorizeUrl: 'https://linear.app/oauth/authorize',
  tokenUrl: 'https://api.linear.app/oauth/token',
  tokenUrlAdded: false,
  scopes: ['read', 'write'],
};

const answered = (over: object = {}) => ({
  data: OFFER,
  error: null,
  isFetching: false,
  isError: false,
  ...over,
});

const showing = () =>
  render(
    <ConnectDialog
      teamId="team_1"
      integration="linear"
      name="Linear"
      actsAs="requester"
      returnTo="/w/acme/inbox/task_1"
      open
      onOpenChange={() => {}}
    />,
  );

const goOn = () => screen.getByRole('button', { name: 'Continue to Linear' });

beforeEach(() => {
  connect.mockClear();
  failed.mockReturnValue(null);
  offer.mockReturnValue(answered());
});

describe('ConnectDialog', () => {
  it('shows where the access goes before the person signs in, and marks what is new', () => {
    showing();

    const servers = screen.getAllByRole('listitem');

    expect(servers.map((each) => each.textContent)).toEqual([
      'files.example.comNew',
      'api.linear.app',
    ]);
    const dialog = screen;
    expect(dialog.getByRole('dialog')).toHaveTextContent(
      'Sign-in pagelinear.app',
    );
    expect(dialog.getByRole('dialog')).toHaveTextContent(
      'Token addresshttps://api.linear.app/oauth/token',
    );
    expect(dialog.getByText('read, write')).toBeInTheDocument();
    expect(dialog.getByText('Bob, October 5, 2026')).toBeInTheDocument();
  });

  it('counts the addresses and the new ones, and says when it asks again', () => {
    const { unmount } = showing();

    expect(screen.getByText('2 addresses, 1 new')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Tools act as you on tasks you start. If a new address is added, we ask you again.',
    );

    unmount();
    offer.mockReturnValue(
      answered({
        data: {
          ...OFFER,
          servers: [{ origin: 'https://api.linear.app', added: false }],
        },
      }),
    );
    showing();

    expect(screen.queryByText(/^1 address/)).not.toBeInTheDocument();
  });

  it('shows a new token address before the list, and a known one after it', () => {
    const labels = () =>
      screen.getAllByRole('term').map((each) => each.textContent);
    const { unmount } = showing();

    expect(labels().slice(0, 3)).toEqual([
      'Your access goes to',
      'Sign-in page',
      'Token address',
    ]);

    unmount();
    offer.mockReturnValue(
      answered({ data: { ...OFFER, tokenUrlAdded: true } }),
    );
    showing();

    expect(labels().slice(0, 3)).toEqual([
      'Token address',
      'Your access goes to',
      'Sign-in page',
    ]);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Token addresshttps://api.linear.app/oauth/tokenNew',
    );
  });

  it('sends exactly the servers it showed', async () => {
    showing();

    await userEvent.click(goOn());

    expect(connect).toHaveBeenCalledWith({
      integration: 'linear',
      actsAs: 'requester',
      returnTo: '/w/acme/inbox/task_1',
      agreed: {
        servers: ['https://files.example.com', 'https://api.linear.app'],
        tokenUrl: 'https://api.linear.app/oauth/token',
      },
    });
  });

  it('marks what came in while the person was looking at the list', async () => {
    connect.mockImplementationOnce(() => {
      offer.mockReturnValue(
        answered({
          data: {
            ...OFFER,
            servers: [
              ...OFFER.servers,
              { origin: 'https://more.example.com', added: false },
            ],
          },
        }),
      );
      failed.mockReturnValue(new Error('Linear was changed.'));
    });
    showing();

    await userEvent.click(goOn());

    expect(screen.getByRole('alert')).toHaveTextContent('Linear was changed.');
    expect(
      screen.getAllByRole('listitem').map((each) => each.textContent),
    ).toEqual([
      'files.example.comNew',
      'more.example.comNew',
      'api.linear.app',
    ]);
  });

  it('says that it connects again where the person had connected before', () => {
    render(
      <ConnectDialog
        teamId="team_1"
        integration="linear"
        name="Linear"
        again
        open
        onOpenChange={() => {}}
      />,
    );

    expect(
      screen.getByRole('dialog', {
        name: 'Connect the team’s Linear account again?',
      }),
    ).toBeInTheDocument();
  });

  it('lets nobody agree while it reads the list again, or could not read it', () => {
    offer.mockReturnValue(answered({ isFetching: true }));
    const { unmount } = showing();

    expect(goOn()).toBeDisabled();
    expect(screen.queryAllByRole('listitem')).toEqual([]);

    unmount();
    offer.mockReturnValue(
      answered({ isError: true, error: new Error('It did not answer.') }),
    );
    showing();

    expect(goOn()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('It did not answer.');
  });
});
