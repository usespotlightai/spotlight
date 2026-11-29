import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PatternReview } from '@/components/features/maintenance/PatternReview';
import type {
  PatternFromCorrectionsResponseDto,
  PatternFromUsageResponseDto,
  UsageSettlingResponseDto,
} from '@/lib/api';
import type { Correction, Pattern, PatternDetail } from '@/lib/maintenance';

const found = {
  data: undefined as PatternDetail | undefined,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null,
  refetch: vi.fn(),
};
const decide = {
  mutate: vi.fn(),
  isPending: false,
  isError: false,
  error: null,
  variables: undefined,
};

vi.mock('@/hooks/api/useMaintenance', () => ({
  usePattern: () => found,
  useDecidePattern: () => decide,
}));

const pattern = (
  over: Partial<PatternFromCorrectionsResponseDto>,
): PatternFromCorrectionsResponseDto => ({
  id: 'pattern_1',
  lineId: 'line_1',
  key: 'missing-null-check',
  summary: 'Agents read optional settings without a null check',
  type: 'codebase',
  source: 'corrections',
  state: 'surfaced',
  rank: 1,
  seen: 3,
  tasks: 2,
  recentSeen: 3,
  recentTasks: 2,
  lastSeenAt: '2026-11-27T10:00:00.000Z',
  surfacedAt: '2026-11-27T10:00:00.000Z',
  fixingSince: null,
  dismissedUntil: null,
  route: null,
  historyCheck: null,
  fix: null,
  ...over,
});

const usage = (
  over: Partial<PatternFromUsageResponseDto> = {},
): PatternFromUsageResponseDto => ({
  id: 'pattern_1',
  lineId: 'line_1',
  key: 'usage:cost-outlier:station_build',
  summary:
    'Implementation costs $0.84 per accepted run, 2.6× its baseline of $0.32',
  type: 'station',
  source: 'usage',
  detector: 'cost-outlier',
  stationId: 'station_build',
  state: 'surfaced',
  rank: 1.3125,
  seen: 10,
  tasks: 4,
  recentSeen: 10,
  recentTasks: 4,
  lastSeenAt: '2026-11-27T10:00:00.000Z',
  surfacedAt: '2026-11-27T11:00:00.000Z',
  fixingSince: null,
  dismissedUntil: null,
  route: null,
  settling: null,
  finding: {
    facts: [
      {
        label: 'Cost per accepted run',
        value: '$0.84 over the last 10 runs',
      },
      { label: 'Baseline', value: '$0.32 over the 30 runs before' },
    ],
    examples: [{ runId: 'run_costly', note: '$3.10, accepted' }],
  },
  ...over,
});

const correction: Correction = {
  id: 'correction_1',
  taskId: 'task_1',
  source: 'review-comment',
  text: 'The timeout can be null here.',
  repository: 'acme/api',
  path: 'src/settings.ts',
  lineStart: 41,
  lineEnd: 44,
  before: null,
  after: null,
  at: '2026-11-27T10:00:00.000Z',
  checked: 'caught',
};

const showing = (
  shown: Pattern,
  filingBlock: PatternDetail['filingBlock'] = null,
) => {
  found.data =
    shown.source === 'corrections'
      ? {
          source: 'corrections',
          pattern: shown,
          corrections: [correction],
          filingBlock,
        }
      : { source: 'usage', pattern: shown, filingBlock };
  return render(
    <MemoryRouter>
      <PatternReview slug="acme" teamId="team_1" patternId="pattern_1" />
    </MemoryRouter>,
  );
};

beforeEach(() => decide.mutate.mockReset());

describe('PatternReview', () => {
  it('shows the corrections behind a pattern', () => {
    showing(pattern({}));

    expect(screen.getByText('3 corrections on 2 tasks')).toBeInTheDocument();
    expect(screen.getAllByText('Corrections')).toHaveLength(2);
    expect(
      screen.getByText('The timeout can be null here.'),
    ).toBeInTheDocument();
    expect(screen.getByText('src/settings.ts:41-44')).toBeInTheDocument();
    expect(screen.getByText('Caught by the new check')).toBeInTheDocument();
  });

  it('shows what the runs of a usage pattern show, and its costliest runs', () => {
    showing(usage());

    expect(screen.getByText('10 runs on 4 tasks')).toBeInTheDocument();
    expect(screen.getByText('Cost outlier in the runs')).toBeInTheDocument();
    expect(
      screen.getByText('$0.32 over the 30 runs before'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: '$3.10, accepted' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_costly');
    expect(
      screen.queryByRole('heading', { name: 'Corrections' }),
    ).not.toBeInTheDocument();
  });

  it('sends a usage pattern to a search of its station', async () => {
    showing(usage());

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('says what a fixed usage pattern waits for before it settles', () => {
    const fixing = {
      state: 'fixing',
      fixingSince: '2026-11-28T10:00:00.000Z',
      route: { kind: 'search', taskId: null, memoryId: null },
    } as const;
    const settled = (
      runs: number,
      waitingFor: UsageSettlingResponseDto['waitingFor'],
    ) =>
      showing(
        usage({
          ...fixing,
          settling: {
            runs,
            needs: 10,
            waitingFor,
            everyRunCountsAt: '2026-12-12T10:00:00.000Z',
          },
        }),
      );
    const says = (
      runs: number,
      waitingFor: UsageSettlingResponseDto['waitingFor'],
      text: string,
    ) => {
      const view = settled(runs, waitingFor);
      expect(screen.getByText(text)).toBeInTheDocument();
      view.unmount();
    };

    says(0, 'runs-on-new-config', 'Fixed, waiting for runs on a new config');
    says(4, 'runs-on-new-config', 'Fixed, 4 of 10 runs on the new config');
    says(3, 'runs', 'Fixed, 3 of 10 runs since the fix');
    says(10, 'another-task', 'Fixed, waiting for runs on another task');
    says(0, 'time', 'Fixed, counting runs from Dec 12');
  });

  it('files a codebase pattern as a task', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ patternId: 'pattern_1', decision: 'file' }),
    );
  });

  it('says why a pattern cannot be filed while every maintenance slot is taken', () => {
    showing(pattern({}), 'slots-full');

    const file = screen.getByRole('button', { name: 'File a task' });

    expect(file).toBeDisabled();
    expect(file).toHaveAccessibleDescription(
      'Each maintenance slot on this line is taken. Filing opens when a maintenance task finishes.',
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });

  it('sends a station pattern to a station search', async () => {
    showing(pattern({ type: 'station' }));

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('dismisses a pattern', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismiss' }),
    );
  });

  it('says how often people corrected it since the fix', () => {
    showing(
      pattern({
        state: 'fixing',
        fix: { before: 0.31, after: 0.12, verdict: 'better' },
      }),
    );

    expect(
      screen.getByText('Fewer corrections: 0.12 per run, 0.31 before'),
    ).toBeInTheDocument();
  });

  it('keeps the link it is given beside the decision', () => {
    found.data = {
      source: 'corrections',
      pattern: pattern({}),
      corrections: [correction],
      filingBlock: null,
    };
    render(
      <MemoryRouter>
        <PatternReview slug="acme" teamId="team_1" patternId="pattern_1">
          <a href="/pattern">Open the pattern</a>
        </PatternReview>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('link', { name: 'Open the pattern' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File a task' })).toBeVisible();
  });

  it('links a filed pattern to its maintenance task and offers no choice', () => {
    showing(
      pattern({
        state: 'filed',
        route: { kind: 'task', taskId: 'task_fix', memoryId: null },
      }),
    );

    expect(screen.getByRole('link', { name: 'Filed' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_fix',
    );
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });
});
