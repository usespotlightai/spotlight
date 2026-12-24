import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { Insights } from '@/routes/Insights';

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
    isPending: false,
  }),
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
vi.mock('@/components/features/insights/TeamInsights', () => ({
  TeamInsights: () => <p>The team’s insights</p>,
}));

describe('Insights', () => {
  const showing = (path: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/w/:slug/team/:teamId/insights"
              element={<Insights />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('names only the tab in the breadcrumb, leading back to Insights', () => {
    showing('/w/acme/team/team_1/insights?tab=stations&stationId=station_impl');

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Insights\s*Stations/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Stations' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Implementation')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Insights' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights',
    );
  });

  it('opens the team’s insights under an Insights breadcrumb, with a period to pick', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={['/w/acme/team/team_1/insights?period=7d']}
        >
          <Routes>
            <Route
              path="/w/:slug/team/:teamId/insights"
              element={<Insights />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Insights\s*Overview/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Overview' }),
    ).toBeInTheDocument();
    expect(screen.getByText('The team’s insights')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Time range' }),
    ).toHaveTextContent('Past 7 days');
  });

  it('offers no time range on the Patterns tab, which counts no period', () => {
    showing('/w/acme/team/team_1/insights?tab=patterns');

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Insights\s*Patterns/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Patterns' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Time range' }),
    ).not.toBeInTheDocument();
  });
});
