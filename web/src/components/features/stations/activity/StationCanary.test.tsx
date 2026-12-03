import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { StationCanary } from '@/components/features/stations/activity/StationCanary';
import type { CanaryResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

const canaries = vi.fn<() => CanaryResponseDto[]>();
const stop = vi.fn();

vi.mock('@/hooks/api/useCanaries', () => ({
  useCanaries: () => ({ data: canaries() }),
}));

vi.mock('@/hooks/api/useStopCanary', () => ({
  useStopCanary: () => ({ mutate: stop, isPending: false }),
}));

const CANARY = partial<CanaryResponseDto>({
  canaryId: 'canary_1',
  stationId: 'station_1',
  state: 'running',
  share: 0.3,
  margin: 0.05,
  endsAt: '2026-12-17T09:00:00.000Z',
  ending: null,
  approvedBy: 'review:octocat',
  live: { runs: 70, settled: 60, costed: 60, spent: 60 },
  variant: { runs: 30, settled: 25, costed: 25, spent: 26 },
  extraCost: 1,
  ceiling: 10,
  currency: 'USD',
  guards: [
    {
      guard: 'sent-back-or-held',
      live: { count: 6, of: 60 },
      variant: { count: 2, of: 25 },
      difference: -0.02,
      lower: -0.2,
      upper: 0.16,
    },
  ],
});

describe('StationCanary', () => {
  it('reads the running canary of the station, its guards and spend, and stops it', async () => {
    canaries.mockReturnValue([
      { ...CANARY, stationId: 'elsewhere', canaryId: 'canary_0' },
      CANARY,
    ]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByText('Sent back, held or failed')).toBeTruthy();
    expect(screen.getByText('8% of 25')).toBeTruthy();
    expect(screen.getByText('Not clear yet')).toBeTruthy();
    expect(screen.getByText(/Approved by octocat on GitHub/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    expect(stop).toHaveBeenCalledWith({
      teamId: 'team_1',
      canaryId: 'canary_1',
    });
  });

  it('says why an ended canary ended, with no stop', () => {
    canaries.mockReturnValue([{ ...CANARY, state: 'failed', ending: 'worse' }]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('Failed')).toBeTruthy();
    expect(
      screen.getByText(
        'The new config did worse than live by more than the margin.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('says when no canary has run at the station', () => {
    canaries.mockReturnValue([]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('No canary has run at this station.')).toBeTruthy();
  });
});
