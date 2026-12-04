import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { StationSearchability } from '@/components/features/stations/activity/StationSearchability';
import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';

type SearchabilityQuery = {
  data: StationSearchabilityResponseDto | undefined;
  isPending: boolean;
  errorUpdateCount: number;
  error: unknown;
  isFetching: boolean;
  refetch: () => void;
};

const searchability = vi.fn<() => SearchabilityQuery>();

vi.mock('@/hooks/api/useStationSearchability', () => ({
  useStationSearchability: () => searchability(),
}));

const SEARCHES_OFF: NotSearchableResponseDto = {
  kind: 'searches-off',
  reason: 'searches are off for this station',
  todo: 'turn search on for the line or the station',
  blocking: true,
  says: 'Not searchable: searches are off for this station — turn search on for the line or the station.',
};

const NO_RUNS: NotSearchableResponseDto = {
  kind: 'no-runs-to-replay',
  reason: 'no accepted runs to replay yet',
  todo: 'accept work done at this station: searches replay tasks people accepted',
  blocking: true,
  says: 'Not searchable: no accepted runs to replay yet — accept work done at this station: searches replay tasks people accepted.',
};

const NO_JUDGE: NotSearchableResponseDto = {
  kind: 'no-judge',
  reason: 'the station has no judge',
  todo: 'add a judge block with claims that a good run at this station makes true',
  blocking: false,
  says: 'Searches tell less apart: the station has no judge — add a judge block with claims that a good run at this station makes true.',
};

const loaded = (reasons: NotSearchableResponseDto[]): SearchabilityQuery => ({
  data: {
    stationId: 'station_1',
    searchable: !reasons.some((each) => each.blocking),
    calibration: 'tracks-live',
    reasons,
  },
  isPending: false,
  errorUpdateCount: 0,
  error: null,
  isFetching: false,
  refetch: vi.fn(),
});

const failing = (error: unknown): SearchabilityQuery => ({
  data: undefined,
  isPending: false,
  errorUpdateCount: 1,
  error,
  isFetching: false,
  refetch: vi.fn(),
});

const show = () =>
  render(<StationSearchability teamId="team_1" stationId="station_1" />);

const reasons = () =>
  within(
    screen.getByRole('list', {
      name: 'Why searches can’t run or tell less apart',
    }),
  ).getAllByRole('listitem');

describe('StationSearchability', () => {
  it('shows nothing for a searchable station', () => {
    searchability.mockReturnValue(loaded([]));

    const { container } = show();

    expect(container.textContent).toBe('');
  });

  it('shows nothing while it loads', () => {
    searchability.mockReturnValue({
      ...loaded([]),
      data: undefined,
      isPending: true,
    });

    const { container } = show();

    expect(container.textContent).toBe('');
  });

  it('reads one blocking reason as a notice, in the API’s words', () => {
    searchability.mockReturnValue(loaded([SEARCHES_OFF]));

    show();

    const [only] = reasons();
    expect(reasons()).toHaveLength(1);
    expect(only.textContent).toBe(SEARCHES_OFF.says);
    expect(only.dataset.blocking).toBe('true');
    expect(only.className).toContain('text-foreground');
  });

  it('lists several reasons, blocking ones first', () => {
    searchability.mockReturnValue(loaded([NO_JUDGE, SEARCHES_OFF, NO_RUNS]));

    show();

    expect(reasons().map((each) => each.textContent)).toEqual([
      SEARCHES_OFF.says,
      NO_RUNS.says,
      NO_JUDGE.says,
    ]);
  });

  it('reads a non-blocking reason as a quieter hint', () => {
    searchability.mockReturnValue(loaded([NO_JUDGE]));

    show();

    const [only] = reasons();
    expect(only.textContent).toBe(NO_JUDGE.says);
    expect(only.dataset.blocking).toBe('false');
    expect(only.className).toContain('text-muted-foreground');
  });

  it('offers to try again when it could not load', async () => {
    const query = failing({ status: 500 });
    searchability.mockReturnValue(query);

    show();

    expect(
      screen.getByText('Whether searches can run here could not be loaded.'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(query.refetch).toHaveBeenCalled();
  });

  it('shows nothing when the station has no live config to search yet', () => {
    searchability.mockReturnValue(failing({ status: 404 }));

    const { container } = show();

    expect(container.textContent).toBe('');
  });
});
