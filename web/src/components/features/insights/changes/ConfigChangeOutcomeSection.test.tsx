import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ConfigChangeOutcomeSection } from '@/components/features/insights/changes/ConfigChangeOutcomeSection';
import type { ConfigChangeOutcome } from '@/lib/config-change-outcomes';
import {
  RESTORED_MEASURES,
  SUPERSEDED_MEASURES,
  UNCOMPARED_MEASURES,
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
  baseline: 'previous-config',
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

    const table = screen.getByRole('table', { name: 'Change outcome' });

    expect(
      within(table).getByRole('row', { name: /Follow-ups per run/ }),
    ).toHaveTextContent('0.401.30Worse');
    expect(
      within(table).getByRole('row', { name: /Cost per successful run/ }),
    ).toHaveTextContent('$1.80$1.20Better');
  });

  it('shows the share of runs that asked a person and the run time, with their verdicts', () => {
    answer.current = queried({ outcomes: [outcome] });
    shown();

    const table = screen.getByRole('table', { name: 'Change outcome' });

    expect(
      within(table).getByRole('row', { name: /Asked a person/ }),
    ).toHaveTextContent('3%90%Worse');
    expect(
      within(table).getByRole('row', { name: /Run time/ }),
    ).toHaveTextContent('20s4m 24sWorse');
  });

  it('shows only the measures an older outcome has', () => {
    answer.current = queried({
      outcomes: [{ ...outcome, measures: WORSE_MEASURES.slice(0, 3) }],
    });
    shown();

    const table = screen.getByRole('table', { name: 'Change outcome' });

    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).queryByText('Asked a person')).toBeNull();
  });

  it('shows how many runs it collected while the window is open', () => {
    answer.current = queried({
      outcomes: [
        {
          ...outcome,
          window: 'collecting',
          collected: 4,
          closedAt: null,
          baseline: null,
          measures: [],
        },
      ],
    });
    shown();

    expect(screen.getByText('4 of 10 runs')).toBeInTheDocument();
  });

  it('says there is no verdict and shows no numbers when a newer change cut the window short', () => {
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

    expect(screen.getByText('3 of 10 runs')).toBeInTheDocument();
    expect(screen.getByText(/No verdict\./)).toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Change outcome' }),
    ).not.toBeInTheDocument();
  });

  it('says a measure was not compared rather than giving it a verdict', () => {
    answer.current = queried({
      outcomes: [{ ...outcome, measures: [...UNCOMPARED_MEASURES] }],
    });
    shown();

    const table = screen.getByRole('table', { name: 'Change outcome' });

    expect(
      within(table).getByRole('row', { name: /Follow-ups per run/ }),
    ).toHaveTextContent('Not compared');
    expect(within(table).queryByText('No clear difference')).toBeNull();
    expect(
      screen.getByText(
        'Spotlight couldn’t compare this change. Only 6 runs qualified before the change. A comparison requires 10. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged.',
      ),
    ).toBeInTheDocument();
  });

  it('says what the runs after the change were compared with', () => {
    answer.current = queried({ outcomes: [outcome] });
    shown();

    expect(
      screen.getByText(
        'Compared with 30 runs using the previous configuration. A run counts if it passed work on, someone accepted it, sent it back or put it on hold, or its pull request merged. Earlier runs count only if they match the size of runs after the change.',
      ),
    ).toBeInTheDocument();
  });

  it('says a change that brought back an earlier config was compared with that config', () => {
    answer.current = queried({
      outcomes: [
        {
          ...outcome,
          baseline: 'restored-config',
          measures: [...RESTORED_MEASURES],
        },
      ],
    });
    shown();

    expect(
      screen.getByText(/This change restored a previous configuration\./),
    ).toHaveTextContent(
      'Too few runs qualified on the configuration it replaced, so Spotlight used 30 earlier runs with the restored configuration as the baseline.',
    );
    expect(
      within(
        screen.getByRole('table', { name: 'Change outcome' }),
      ).getAllByText('No clear difference'),
    ).toHaveLength(5);
  });

  it('says so when the change has no outcome on record', () => {
    answer.current = queried({ outcomes: [] });
    shown();

    expect(
      screen.getByText('No outcome recorded for this change.'),
    ).toBeInTheDocument();
  });

  it('shows a skeleton while it loads, and a retry when it could not load', () => {
    answer.current = queried(undefined);
    const { unmount } = shown();

    expect(
      screen.getByRole('status', { name: 'Loading outcome' }),
    ).toBeInTheDocument();
    unmount();

    answer.current = queried(undefined, 1);
    shown();

    expect(
      screen.getByRole('button', { name: /Try again|Retry/ }),
    ).toBeInTheDocument();
  });
});
