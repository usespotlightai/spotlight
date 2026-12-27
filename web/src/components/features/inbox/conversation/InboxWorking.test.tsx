import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { InboxWorking } from '@/components/features/inbox/conversation/InboxWorking';
import type { RunWaiting } from '@/lib/run-waiting';

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: 'member' } }),
}));

const OFFLINE: RunWaiting = {
  reason: 'hosts-offline',
  since: '2026-09-14T08:31:00.000Z',
  quiet: { hosts: ['dev-host'], since: '2026-09-14T08:30:00.000Z' },
  image: null,
  until: null,
  harness: null,
};

const working = (
  progress: 'queued' | 'in-progress',
  waiting: RunWaiting | null,
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/w/acme/inbox/item_1']}>
        <Routes>
          <Route
            path="/w/:slug/inbox/:itemId"
            element={
              <InboxWorking
                station="Triage"
                stationColor="blue"
                stationPosition={0}
                stationCount={3}
                progress={progress}
                waiting={waiting}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('InboxWorking', () => {
  it('says a queued run waits for its offline host', () => {
    working('queued', OFFLINE);

    expect(
      screen.getByText(
        /^Queued: dev-host, the only host that can take this run, has been offline since .+ Ask a workspace admin to start it\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/when a runner is free/)).not.toBeInTheDocument();
  });

  it('says no host is online when none is left that could take the run', () => {
    working('queued', {
      ...OFFLINE,
      quiet: { hosts: [], since: null },
      image: null,
      until: null,
      harness: null,
    });

    expect(
      screen.getByText(
        'Queued: no host that can take this run is online. Ask a workspace admin to add one.',
      ),
    ).toBeInTheDocument();
  });

  it('says the run is paused until its usage limit resets (R11-P3-4)', () => {
    working('queued', {
      reason: 'usage-limit',
      since: OFFLINE.since,
      quiet: null,
      image: null,
      until: new Date(Date.now() + 60 * 60_000).toISOString(),
      harness: 'claude-code',
    });

    expect(
      screen.getByText(/^Paused: usage limit until .+\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/when a runner is free/)).not.toBeInTheDocument();
  });

  it('offers a retry of the usage limit for after a switch to another account (R11-P3-91)', () => {
    working('queued', {
      reason: 'usage-limit',
      since: OFFLINE.since,
      quiet: null,
      image: null,
      until: new Date(Date.now() + 60 * 60_000).toISOString(),
      harness: 'claude-code',
    });

    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toHaveAccessibleDescription('Switched accounts?');
  });

  it('waits for a free runner while the hosts are only busy', () => {
    working('queued', {
      reason: 'hosts-pull',
      since: OFFLINE.since,
      quiet: null,
      image: null,
      until: null,
      harness: null,
    });

    expect(
      screen.getByText('Queued. Triage starts when a runner is free.'),
    ).toBeInTheDocument();
  });

  it('says nothing of the hosts once the run is under way', () => {
    working('in-progress', OFFLINE);

    expect(screen.getByText('Triage is working…')).toBeInTheDocument();
  });
});
