import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StationAlert } from '@/components/features/inbox/alerts/StationAlert';
import type { StationAlertFiring } from '@/lib/station-alert';
import { partial } from '@/test/partial';

type Queried = {
  data: unknown;
  isPending: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  error: unknown;
  refetch: () => void;
};

const queried = (
  data: unknown,
  errorUpdateCount = 0,
  error: unknown = null,
): Queried => ({
  data,
  isPending: data === undefined && errorUpdateCount === 0,
  isFetching: false,
  errorUpdateCount,
  error,
  refetch: vi.fn(),
});

const answer: { alert: Queried } = { alert: queried(undefined) };

vi.mock('@/hooks/api/useStationAlert', () => ({
  useStationAlert: () => answer.alert,
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      {
        id: 'line_1',
        key: 'delivery',
        name: 'Delivery',
        repositories: [],
        reactions: [],
        stations: [
          {
            id: 'station_impl',
            key: 'implementation',
            name: 'Implementation',
            kind: 'work',
            color: '#000',
            position: 0,
          },
        ],
      },
    ],
  }),
}));

const ALERT = partial<StationAlertFiring>({
  alertId: 'alert_1',
  lineId: 'line_1',
  stationId: 'station_impl',
  rule: {
    measure: 'sent_back_rate',
    risesBy: 0.15,
    fallsBy: null,
    above: null,
    below: null,
    over: 10,
  },
  value: 0.4,
  baseline: 0.2,
  change: {
    unit: 'points',
    by: 0.2,
    fromZero: false,
    direction: 'up',
    tone: 'bad',
  },
  runId: 'run_2',
  taskId: 'task_1',
  firedAt: '2026-09-30T10:00:00.000Z',
  insightsPeriod: '7d',
  resolvedAt: null,
  currency: 'USD',
  series: [
    { runId: 'run_1', endedAt: '2026-09-29T10:00:00.000Z', value: 0.2 },
    { runId: 'run_2', endedAt: '2026-09-30T10:00:00.000Z', value: 0.4 },
  ],
});

const showing = (standalone = true) =>
  render(
    <MemoryRouter initialEntries={['/w/acme/inbox/request_1']}>
      <Routes>
        <Route
          path="/w/:slug/inbox/:itemId"
          element={
            <StationAlert
              slug="acme"
              teamId="team_1"
              alertId="alert_1"
              standalone={standalone}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  answer.alert = queried(ALERT);
});

describe('StationAlert', () => {
  it('shows a faithful skeleton while it loads', () => {
    answer.alert = queried(undefined);

    showing();

    expect(
      screen.getByRole('status', { name: 'Loading alert' }),
    ).toBeInTheDocument();
  });

  it('offers to try again where it could not load', async () => {
    answer.alert = queried(undefined, 1);

    showing();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(answer.alert.refetch).toHaveBeenCalled();
  });

  it('tells someone off the team that only its members can see the alert', () => {
    answer.alert = queried(undefined, 1, { statusCode: 404 });

    showing();

    expect(
      screen.getByText('Only team members can see this alert'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /try again/i }),
    ).not.toBeInTheDocument();
  });

  it('heads the page like a notice, and lists what the runs did as facts', () => {
    showing();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Alert fired at Implementation',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Firing since Sep 30')).toBeInTheDocument();
    expect(screen.getByText('Sent-back rate')).toBeInTheDocument();
    expect(screen.getByText('40% of the last 10 runs')).toBeInTheDocument();
    expect(screen.getByText('20% over the 10 runs before')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Recent runs' }),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="alert-chart"]'),
    ).toBeInTheDocument();
  });

  it('links to the station on Insights over the period the alert says, and to a chat that improves it', () => {
    showing();

    expect(
      screen.queryByRole('link', { name: 'Open the station' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open in Insights' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=stations&period=7d#station-station_impl',
    );
    expect(screen.getByRole('link', { name: 'Ask the agent' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/agent',
    );
  });

  it('says when the station alert resolved, drops the agent link, and says when its runs are gone', () => {
    answer.alert = queried({
      ...ALERT,
      resolvedAt: '2026-10-01T10:00:00.000Z',
      series: [],
    });

    showing();

    expect(screen.getByText(/Back under the alert since/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'The runs associated with this alert have been deleted.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Ask the agent' }),
    ).not.toBeInTheDocument();
  });

  it('heads the alert in a task thread with an h3, no time, and its runs under an h4', () => {
    showing(false);

    expect(
      screen.getByRole('heading', {
        level: 3,
        name: 'Alert fired at Implementation',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(document.querySelector('time')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 4, name: 'Recent runs' }),
    ).toBeInTheDocument();
  });

  it('says no run has a reading where no run in the series has a value', () => {
    answer.alert = queried({
      ...ALERT,
      baseline: null,
      series: [
        { runId: 'run_1', endedAt: '2026-09-29T10:00:00.000Z', value: null },
      ],
    });

    showing();

    expect(
      screen.getByText(
        'No readings available for the runs associated with this alert.',
      ),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="alert-chart"]'),
    ).not.toBeInTheDocument();
  });
});
