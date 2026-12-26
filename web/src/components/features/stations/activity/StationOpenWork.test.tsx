import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StationOpenWork } from '@/components/features/stations/activity/StationOpenWork';
import type { PlatformPool } from '@/hooks/usePlatformPool';
import type {
  RunningCalibration,
  StationRunningReplays,
} from '@/lib/station-open-work';

const platformPool = vi.fn<() => PlatformPool | null>();

vi.mock('@/hooks/usePlatformPool', () => ({
  usePlatformPool: () => platformPool(),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [] }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { role: 'member' } }),
}));

const CALIBRATION: RunningCalibration = {
  replayId: 'replay_calibration',
  startedAt: '2026-12-03T00:15:00.000Z',
  spent: { amount: 4.53, currency: 'USD' },
  ceiling: { amount: 6, currency: 'USD' },
  pausedAt: null,
  waiting: {
    work: 'judging',
    reason: 'platform-pool-disabled',
    since: '2026-12-03T00:20:00.000Z',
    quiet: null,
    image: null,
    until: null,
    harness: null,
  },
};

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <StationOpenWork
          slug="acme"
          teamId="team"
          stationId="station"
          maintenance={undefined}
          running={RUNNING}
          failed={false}
          retrying={false}
          onRetry={() => undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const RUNNING: StationRunningReplays = {
  search: null,
  calibration: CALIBRATION,
  lastCalibration: null,
  checks: [],
};

describe('StationOpenWork of a calibration that waits for a platform pool that is off', () => {
  beforeEach(() => {
    platformPool.mockReturnValue(null);
  });

  it('leads to the page that turns the pool on', () => {
    platformPool.mockReturnValue({
      name: 'Cloud',
      description: 'No setup.',
      path: '/on',
    });
    show();

    expect(screen.getByText(/^Waiting since .+\.$/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn on Cloud' })).toHaveAttribute(
      'href',
      '/on',
    );
    expect(screen.queryByText(/operator/)).toBeNull();
  });

  it('sends people to the operator when a workspace cannot turn it on itself', () => {
    show();

    expect(
      screen.getByText(/Ask the operator of this deployment/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
