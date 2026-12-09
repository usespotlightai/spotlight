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
          },
        }}
      />,
    );

    const row = screen.getByRole('list', { name: 'Calibrated the station' });
    expect(row.textContent).toMatch(
      /^Calibrated the stationEnded .+, \$9\.16 of \$21\.00 spent$/,
    );
  });

  it('shows nothing while no calibration ended lately', () => {
    const { container } = render(<LastCalibration running={RUNNING} />);

    expect(container.textContent).toBe('');
  });
});
