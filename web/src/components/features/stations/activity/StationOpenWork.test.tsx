import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StationOpenWork } from '@/components/features/stations/activity/StationOpenWork';
import type { PlatformPool } from '@/hooks/usePlatformPool';
import type { RunningCalibration } from '@/lib/station-open-work';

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

const WAITING: NonNullable<RunningCalibration['waiting']> = {
  work: 'judging',
  reason: 'platform-pool-disabled',
  since: '2026-12-03T00:20:00.000Z',
  quiet: null,
  image: null,
  until: null,
  harness: null,
};

const CALIBRATION: RunningCalibration = {
  replayId: 'replay_calibration',
  startedAt: '2026-12-03T00:15:00.000Z',
  spent: { amount: 4.53, currency: 'USD' },
  ceiling: { amount: 6, currency: 'USD' },
  pausedAt: null,
  waiting: WAITING,
};

const show = (calibration = CALIBRATION) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <StationOpenWork
          slug="acme"
          teamId="team"
          stationId="station"
          maintenance={undefined}
          running={{
            search: null,
            calibration,
            lastCalibration: null,
            checks: [],
          }}
          failed={false}
          retrying={false}
          onRetry={() => undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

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

  it('does not offer the pool to a calibration that waits for something else', () => {
    platformPool.mockReturnValue({
      name: 'Cloud',
      description: 'No setup.',
      path: '/on',
    });
    show({
      ...CALIBRATION,
      waiting: { ...WAITING, reason: 'no-pool-matches' },
    });

    expect(
      screen.getByText(
        /Connect a compatible pool or host to start this judging run\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Cloud/)).toBeNull();
  });

  it('sends people to the operator when a workspace cannot turn it on itself', () => {
    show();

    expect(screen.getByText(/ask the deployment operator/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
