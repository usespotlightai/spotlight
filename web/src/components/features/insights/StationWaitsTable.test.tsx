import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { StationWaitsTable } from '@/components/features/insights/StationWaitsTable';
import type { StationFlow } from '@/lib/insights';

const SPREAD = { p50Ms: null, p90Ms: null, count: 0 };

const STATION: StationFlow = {
  lineId: 'line_1',
  stationId: 'station_build',
  tasks: 3,
  tasksBefore: 0,
  tasksChange: null,
  taskIds: [],
  runs: 3,
  queued: SPREAD,
  running: SPREAD,
  inbox: SPREAD,
  asks: 2,
  unanswered: 1,
};

describe('StationWaitsTable', () => {
  it('names the count of times a station asked a person as the People tab does', () => {
    render(
      <MemoryRouter>
        <StationWaitsTable
          slug="acme"
          teamId="team_1"
          stations={[STATION]}
          names={new Map()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Conversations')).toBeInTheDocument();
    expect(screen.queryByText('Asks')).not.toBeInTheDocument();
  });
});
