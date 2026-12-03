import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { StationCanary } from '@/components/features/stations/activity/StationCanary';
import type { CanaryResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

const canaries = vi.fn<() => CanaryResponseDto[]>();
const stop = vi.fn();
const stopping = vi.fn(() => ({
  mutate: stop,
  isPending: false,
  isError: false,
  error: null as unknown,
}));

vi.mock('@/hooks/api/useCanaries', () => ({
  useCanaries: () => ({ data: canaries() }),
}));

vi.mock('@/hooks/api/useStopCanary', () => ({
  useStopCanary: () => stopping(),
}));

const CANARY = partial<CanaryResponseDto>({
  canaryId: 'canary_1',
  stationId: 'station_1',
  state: 'running',
  share: 0.3,
  margin: 0.05,
  startedAt: '2026-12-03T09:00:00.000Z',
  endsAt: '2026-12-17T09:00:00.000Z',
  ending: null,
  approvedBy: 'review:octocat',
  live: { runs: 70, settled: 60, costed: 60, spent: 60 },
  variant: { runs: 30, settled: 25, costed: 25, spent: 26 },
  extraCost: 1,
  extraCostAtLeast: 0.5,
  ceiling: 10,
  patternFrom: null,
  currency: 'USD',
  guards: [
    {
      guard: 'sent-back-or-held',
      live: { count: 6, of: 60 },
      variant: { count: 2, of: 25 },
      difference: -0.02,
      lower: -0.2,
      upper: 0.16,
      upperAtEnd: 0.12,
    },
  ],
});

describe('StationCanary', () => {
  it('reads the running canary of the station, its guards and spend, and stops it', async () => {
    canaries.mockReturnValue([
      {
        ...CANARY,
        canaryId: 'canary_old',
        state: 'stopped',
        startedAt: '2026-11-01T09:00:00.000Z',
      },
      { ...CANARY, stationId: 'elsewhere', canaryId: 'canary_0' },
      CANARY,
    ]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByText('Sent back, held or failed')).toBeTruthy();
    expect(screen.getByText('8% of 25')).toBeTruthy();
    expect(screen.getByText('Not clear yet')).toBeTruthy();
    expect(
      screen.getByText(
        'Extra spend on the new config: at least 0.50 of 10.00 USD, estimated 1.00.',
      ),
    ).toBeTruthy();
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

  it('says when Spotlight started it, and that the pattern went down', () => {
    canaries.mockReturnValue([
      {
        ...CANARY,
        state: 'passed',
        ending: 'likely-improved',
        approvedBy: 'spotlight',
      },
    ]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(
      screen.getByText(
        'The pattern went down on the new config, at medium confidence.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Approved by Spotlight, for a change no replay can prove/,
      ),
    ).toBeTruthy();
  });

  it('says why a stop failed', () => {
    canaries.mockReturnValue([CANARY]);
    stopping.mockReturnValueOnce({
      mutate: stop,
      isPending: false,
      isError: true,
      error: { message: 'The canary has already ended.' },
    });

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not stop the canary. The canary has already ended.',
    );
  });

  it('says when no canary has run at the station', () => {
    canaries.mockReturnValue([]);

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('No canary has run at this station.')).toBeTruthy();
  });
});
