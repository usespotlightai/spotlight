import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { LinePatterns } from '@/components/features/maintenance/LinePatterns';
import type { LineMaintenanceResponseDto } from '@/lib/api';
import { DELIVERY_ID, INCIDENTS_ID } from '@/mocks/world';
import { lineMaintenanceOf } from '@/mocks/world/correction-patterns';

const found = vi.hoisted(() => ({
  line: null as LineMaintenanceResponseDto | null,
}));

vi.mock('@/hooks/api/useMaintenance', () => ({
  useLineMaintenance: () => ({
    data: found.line,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useDecidePattern: () => ({ isPending: false, mutate: vi.fn() }),
}));

const showing = (line: LineMaintenanceResponseDto) => {
  found.line = line;
  render(
    <MemoryRouter>
      <LinePatterns
        slug="acme"
        teamId="team_1"
        lineId={line.lineId}
        name="Incidents"
      />
    </MemoryRouter>,
  );
};

describe('LinePatterns', () => {
  it('says maintenance needs a station and names the setting on a line with several work stations and no maintenance block', () => {
    showing(lineMaintenanceOf(INCIDENTS_ID, []));

    expect(
      screen.getByText('Maintenance is off on this line'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Maintenance needs a station on a line with several work stations\./,
      ),
    ).toHaveTextContent('Line setting required: maintenance.station');
  });

  it('asks for no station where the line files maintenance at one', () => {
    showing(lineMaintenanceOf(DELIVERY_ID, []));

    expect(
      screen.queryByText(/Maintenance needs a station/),
    ).not.toBeInTheDocument();
  });
});
