import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { StationReplaySet } from '@/components/features/stations/activity/StationReplaySet';
import type { ReplaySetResponseDto } from '@/lib/api';

type SetQuery = {
  data: ReplaySetResponseDto | undefined;
  isPending: boolean;
  errorUpdateCount: number;
  error: unknown;
  isFetching: boolean;
  refetch: () => void;
};

const loaded = (data: ReplaySetResponseDto): SetQuery => ({
  data,
  isPending: false,
  errorUpdateCount: 0,
  error: null,
  isFetching: false,
  refetch: vi.fn(),
});

const replaySet = vi.fn<() => SetQuery>();
const drop = vi.fn();

vi.mock('@/hooks/api/useReplaySet', () => ({
  useReplaySet: () => replaySet(),
  useDropReplaySetEntry: () => ({
    mutate: drop,
    isPending: false,
    isError: false,
    error: null,
  }),
}));

const SET: ReplaySetResponseDto = {
  setId: 'set_1',
  stationId: 'station_1',
  entries: [
    {
      runId: 'run_bundle',
      taskId: 'task_bundle',
      title: 'Split the lab bundle',
      endedAt: '2026-11-01T09:00:00.000Z',
      addedAt: '2026-11-01T09:00:00.000Z',
    },
  ],
  dropped: [],
  stationGone: false,
  refreshRetryAt: null,
};

const shown = () =>
  render(
    <MemoryRouter>
      <StationReplaySet slug="acme" teamId="team_1" stationId="station_1" />
    </MemoryRouter>,
  );

describe('StationReplaySet', () => {
  it('lists the runs of the set, each linking to its run', () => {
    replaySet.mockReturnValue(loaded(SET));

    shown();

    expect(
      screen.getByRole('link', { name: 'Split the lab bundle' }),
    ).toHaveProperty('pathname', '/w/acme/team/team_1/runs/run_bundle');
  });

  it('says so while the set cannot refresh, and not once it does (R11-P3-41)', () => {
    replaySet.mockReturnValue(
      loaded({ ...SET, refreshRetryAt: '2026-12-12T15:00:00.000Z' }),
    );

    const { rerender } = shown();

    expect(screen.getByRole('status').textContent).toBe(
      "Spotlight couldn't refresh the replay set; it tries again later.",
    );

    replaySet.mockReturnValue(loaded(SET));
    rerender(
      <MemoryRouter>
        <StationReplaySet slug="acme" teamId="team_1" stationId="station_1" />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('status')).toBeNull();
  });

  it('drops a run only once a person confirms', async () => {
    const user = userEvent.setup();
    replaySet.mockReturnValue(loaded(SET));

    shown();
    await user.click(
      screen.getByRole('button', {
        name: 'Drop Split the lab bundle from the replay set',
      }),
    );

    expect(drop).not.toHaveBeenCalled();
    expect(screen.getByText('Drop this run from the replay set?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Drop run' }));

    expect(drop).toHaveBeenCalledWith({
      teamId: 'team_1',
      stationId: 'station_1',
      runId: 'run_bundle',
    });
  });

  it('shows nothing at a station with no replay set', () => {
    replaySet.mockReturnValue({
      ...loaded(SET),
      data: undefined,
      errorUpdateCount: 1,
      error: { status: 404 },
    });

    const { container } = shown();

    expect(container.textContent).toBe('');
  });
});
