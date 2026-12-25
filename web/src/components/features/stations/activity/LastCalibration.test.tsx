import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LastCalibration } from '@/components/features/stations/activity/LastCalibration';
import type { StationRunningReplays } from '@/lib/station-open-work';

const RUNNING: StationRunningReplays = {
  search: null,
  calibration: null,
  lastCalibration: null,
  checks: [],
};

describe('LastCalibration', () => {
  it('shows what the last calibration cost once it ended (F10)', () => {
    render(
      <LastCalibration
        running={{
          ...RUNNING,
          lastCalibration: {
            replayId: 'replay_calibration',
            endedAt: '2026-12-03T00:45:00.000Z',
            spent: { amount: 9.16, currency: 'USD' },
            ceiling: { amount: 21, currency: 'USD' },
            outcome: 'read',
            rates: null,
          },
        }}
      />,
    );

    const row = screen.getByRole('list', { name: 'Calibrated the station' });
    expect(row.textContent).toMatch(
      /^Calibrated the stationEnded .+, \$9\.16 of \$21\.00 spent$/,
    );
  });

  // r11-a Code Review (R11-P3-16): 01f62479 stopped at its $11.00 ceiling with no reading, yet read "Calibrated the station".
  it('says a calibration stopped at its limit, or for its price, with no reading', () => {
    const ended = {
      replayId: 'replay_calibration',
      endedAt: '2027-01-09T17:38:00.000Z',
      spent: { amount: 8.63, currency: 'USD' },
      ceiling: { amount: 11, currency: 'USD' },
    };
    const { unmount } = render(
      <LastCalibration
        running={{
          ...RUNNING,
          lastCalibration: { ...ended, outcome: 'ceiling', rates: null },
        }}
      />,
    );

    expect(
      screen.getByRole('list', {
        name: 'Calibration reached the $11.00 limit without a result',
      }).textContent,
    ).toMatch(/Ended .+, \$8\.63 of \$11\.00 spent$/);

    unmount();
    render(
      <LastCalibration
        running={{
          ...RUNNING,
          lastCalibration: {
            ...ended,
            outcome: 'mispriced',
            rates: {
              measured: { amount: 0.22, currency: 'USD' },
              planned: { amount: 0.076, currency: 'USD' },
            },
          },
        }}
      />,
    );

    expect(
      screen.getByRole('list', {
        name: 'Calibration ended without a result. Runs cost $0.22 instead of $0.08.',
      }),
    ).toBeTruthy();
  });

  it('shows nothing while no calibration ended lately', () => {
    const { container } = render(<LastCalibration running={RUNNING} />);

    expect(container.textContent).toBe('');
  });
});
