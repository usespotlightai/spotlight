import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ConfigChangeOutcomeSection } from '@/components/features/insights/changes/ConfigChangeOutcomeSection';
import type { ConfigChangeOutcome } from '@/lib/config-change-outcomes';
import {
  SUPERSEDED_MEASURES,
  WORSE_MEASURES,
} from '@/mocks/world/config-change-outcomes';

const answer: { current: unknown } = { current: undefined };

vi.mock('@/hooks/api/useConfigChangeOutcomes', () => ({
  useConfigChangeOutcomes: () => answer.current,
}));

const queried = (data: unknown, errorUpdateCount = 0) => ({
  data,
  isPending: data === undefined && errorUpdateCount === 0,
  isFetching: false,
  errorUpdateCount,
  refetch: vi.fn(),
});

const outcome: ConfigChangeOutcome = {
  id: 'outcome-1',
  lineId: 'line-1',
  stationId: 'station-1',
  runId: 'run-1',
  tookEffectAt: '2026-11-10T12:00:00.000Z',
  pullRequest: null,
  window: 'closed',
  collected: 10,
  windowRuns: 10,
  closedAt: '2026-11-13T12:00:00.000Z',
  measures: [...WORSE_MEASURES],
};

const shown = () =>
  render(
    <ConfigChangeOutcomeSection
      teamId="team-1"
      period="30d"
      change={{ stationId: 'station-1', runId: 'run-1' }}
    />,
  );

describe('ConfigChangeOutcomeSection', () => {
  it('shows a verdict for each measure once the window is closed', () => {
    answer.current = queried({ outcomes: [outcome] });
    shown();

    const table = screen.getByRole('table', { name: 'Outcome of the change' });

    expect(
      within(table).getByRole('row', { name: /Follow-ups per run/ }),
    ).toHaveTextContent('0.401.30Worse');
    expect(
      within(table).getByRole('row', { name: /Cost per accepted run/ }),
    ).toHaveTextContent('$1.80$1.20Better');
  });

  it('shows how many runs it collected while the window is open', () => {
    answer.current = queried({
      outcomes: [
        {
          ...outcome,
          window: 'collecting',
          collected: 4,
          closedAt: null,
          measures: [],
        },
      ],
    });
    shown();

    expect(screen.getByText('4 of 10 runs')).toBeInTheDocument();
  });

  it('shows the partial numbers and no verdict when a newer change cut the window short', () => {
    answer.current = queried({
      outcomes: [
        {
          ...outcome,
          window: 'superseded',
          collected: 3,
          measures: [...SUPERSEDED_MEASURES],
        },
      ],
    });
    shown();

    const table = screen.getByRole('table', { name: 'Outcome of the change' });

    expect(screen.getByText('3 of 10 runs')).toBeInTheDocument();
    expect(
      within(table).getByRole('row', { name: /Follow-ups per run/ }),
    ).toHaveTextContent('0.401.30');
    expect(
      within(table).queryByRole('columnheader', { name: 'Verdict' }),
    ).not.toBeInTheDocument();
  });

  it('says so when the change has no outcome on record', () => {
    answer.current = queried({ outcomes: [] });
    shown();

    expect(
      screen.getByText('No outcome on record for this change.'),
    ).toBeInTheDocument();
  });

  it('shows a skeleton while it loads, and a retry when it could not load', () => {
    answer.current = queried(undefined);
    const { unmount } = shown();

    expect(
      screen.getByRole('status', { name: 'Loading the outcome' }),
    ).toBeInTheDocument();
    unmount();

    answer.current = queried(undefined, 1);
    shown();

    expect(
      screen.getByRole('button', { name: /Try again|Retry/ }),
    ).toBeInTheDocument();
  });
});
