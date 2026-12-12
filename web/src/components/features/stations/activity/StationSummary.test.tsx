import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { StationSummary } from '@/components/features/stations/activity/StationSummary';
import type { StationRunOutcomes, StationTally } from '@/lib/station-insights';
import { partial } from '@/test/partial';

const inForce = vi.fn<() => StationRunOutcomes['inForce']>();

vi.mock('@/hooks/api/useStationInsights', () => ({
  useStationInsights: () => ({
    data: { stationId: 'station_1', groups: [], inForce: inForce() },
    isPending: false,
    errorUpdateCount: 0,
  }),
}));

const TALLY = partial<StationTally>({
  runs: 42,
  failed: 0,
  stopped: 0,
  checksPassed: 1,
  checksFailed: 0,
  resolutions: { accepted: 1, sentBack: 0, movedOn: 0, failed: 0, other: 41 },
  resolutionShares: {
    accepted: 1 / 42,
    sentBack: 0,
    movedOn: 0,
    failed: 0,
    other: 41 / 42,
  },
  stationOutcomes: { succeeded: 1, cameBack: 0, noVerdict: 41 },
  successRate: 1,
  cancelled: 0,
  passed: 0,
  merged: 1,
  cost: null,
  medianMs: null,
  p90Ms: null,
  unpriced: 0,
  mixedCurrencies: false,
});

const showing = (ends = true) =>
  render(
    <MemoryRouter>
      <StationSummary
        slug="acme"
        teamId="team_1"
        lineId="line_1"
        stationId="station_1"
        ends={ends}
        period="live"
      />
    </MemoryRouter>,
  );

describe('StationSummary', () => {
  it('sums up every listed run of the live config', () => {
    inForce.mockReturnValue({
      live: true,
      tally: TALLY,
      taskFailures: [],
      runFailures: [],
    });

    showing();

    expect(screen.getByText('Latest runs on this config')).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="station-summary"]'),
    ).toHaveTextContent('42');
  });

  it('leads with the share accepted at the end of the line', () => {
    inForce.mockReturnValue({
      live: true,
      tally: TALLY,
      taskFailures: [],
      runFailures: [],
    });

    showing();

    expect(screen.getByText('2% accepted')).toBeInTheDocument();
    expect(screen.queryByText('1 task merged')).not.toBeInTheDocument();
  });

  it('leads with the share that moved on before the end of the line, and counts its merged tasks', () => {
    inForce.mockReturnValue({
      live: true,
      tally: {
        ...TALLY,
        resolutions: {
          accepted: 0,
          sentBack: 0,
          movedOn: 40,
          failed: 0,
          other: 2,
        },
        resolutionShares: {
          accepted: 0,
          sentBack: 0,
          movedOn: 40 / 42,
          failed: 0,
          other: 2 / 42,
        },
        stationOutcomes: { succeeded: 12, cameBack: 28, noVerdict: 2 },
        successRate: 0.3,
        passed: 40,
        merged: 7,
      },
      taskFailures: [],
      runFailures: [],
    });

    showing(false);

    expect(screen.getByText('95% moved on')).toBeInTheDocument();
    expect(screen.getByText('7 tasks merged')).toBeInTheDocument();
    expect(screen.queryByText(/accepted$/)).not.toBeInTheDocument();
  });

  it('says no run has run a config yet, with no tiles', () => {
    inForce.mockReturnValue(null);

    showing();

    expect(screen.getByText('No run on a config yet.')).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="station-summary"]'),
    ).not.toBeInTheDocument();
  });

  it('says the live config has no runs yet, and labels the runs shown as the previous config’s', () => {
    inForce.mockReturnValue({
      live: false,
      tally: TALLY,
      taskFailures: [],
      runFailures: [],
    });

    showing();

    expect(
      screen.getByText('The live config has no runs yet.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Previous config')).toBeInTheDocument();
  });

  it('labels nothing as previous while the runs shown are the live config’s', () => {
    inForce.mockReturnValue({
      live: true,
      tally: TALLY,
      taskFailures: [],
      runFailures: [],
    });

    showing();

    expect(
      screen.queryByText('The live config has no runs yet.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Previous config')).not.toBeInTheDocument();
  });
});
