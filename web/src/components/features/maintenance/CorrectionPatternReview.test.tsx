import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CorrectionPatternReview } from '@/components/features/maintenance/CorrectionPatternReview';
import type {
  Correction,
  CorrectionPattern,
  CorrectionPatternDetail,
} from '@/lib/maintenance';

const found = {
  data: undefined as CorrectionPatternDetail | undefined,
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
  useCorrectionPattern: () => found,
  useDecidePattern: () => decide,
}));

const pattern = (over: Partial<CorrectionPattern>): CorrectionPattern => ({
  id: 'pattern_1',
  lineId: 'line_1',
  key: 'missing-null-check',
  summary: 'Agents read optional settings without a null check',
  type: 'codebase',
  state: 'surfaced',
  rank: 6,
  corrections: 3,
  tasks: 2,
  recentCorrections: 3,
  recentTasks: 2,
  lastCorrectedAt: '2026-11-27T10:00:00.000Z',
  surfacedAt: '2026-11-27T10:00:00.000Z',
  fixingSince: null,
  dismissedUntil: null,
  route: null,
  historyCheck: null,
  fix: null,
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
  shown: CorrectionPattern,
  filingBlock: CorrectionPatternDetail['filingBlock'] = null,
) => {
  found.data = { pattern: shown, corrections: [correction], filingBlock };
  return render(
    <MemoryRouter>
      <CorrectionPatternReview
        slug="acme"
        teamId="team_1"
        patternId="pattern_1"
      />
    </MemoryRouter>,
  );
};

beforeEach(() => decide.mutate.mockReset());

describe('CorrectionPatternReview', () => {
  it('shows the corrections behind a pattern', () => {
    showing(pattern({}));

    expect(screen.getByText('3 corrections on 2 tasks')).toBeInTheDocument();
    expect(
      screen.getByText('The timeout can be null here.'),
    ).toBeInTheDocument();
    expect(screen.getByText('src/settings.ts:41-44')).toBeInTheDocument();
    expect(screen.getByText('Caught by the new check')).toBeInTheDocument();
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
      pattern: pattern({}),
      corrections: [correction],
      filingBlock: null,
    };
    render(
      <MemoryRouter>
        <CorrectionPatternReview
          slug="acme"
          teamId="team_1"
          patternId="pattern_1"
        >
          <a href="/pattern">Open the pattern</a>
        </CorrectionPatternReview>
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
