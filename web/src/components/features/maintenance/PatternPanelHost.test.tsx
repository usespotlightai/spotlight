import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PatternPanelHost } from '@/components/features/maintenance/PatternPanelHost';
import { PatternTable } from '@/components/features/maintenance/PatternTable';
import type { PatternFromCorrectionsResponseDto } from '@/lib/api';
import type { PatternDetail } from '@/lib/maintenance';

type Found = {
  data: PatternDetail | undefined;
  isPending: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  error: unknown;
  refetch: () => void;
};

const answers = vi.hoisted(() => new Map<string, Found>());

vi.mock('@/hooks/api/useMaintenance', () => ({
  usePattern: (_teamId: string, patternId: string) => answers.get(patternId),
  useDecidePattern: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
  useUnlinkPattern: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
}));

const pattern = (
  id: string,
  summary: string,
): PatternFromCorrectionsResponseDto => ({
  id,
  lineId: 'line_1',
  key: id,
  summary,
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
  searchEnd: null,
  searchRefusal: null,
  searchBlock: null,
  searchPullRequest: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  fixProofs: [],
  dismissedUntil: null,
  dismissedReason: null,
  verdictWait: null,
  outsideChange: null,
  changeVerdict: null,
  route: null,
  filesTo: 'task',
  stationIds: ['station_build'],
  link: null,
  linked: [],
  linkRoute: null,
  waitingReason: null,
  merges: [],
  threshold: { seen: 3, tasks: 2, withinDays: 14 },
  historyCheck: null,
  fix: null,
  addressed: null,
});

const NULL_CHECK = pattern(
  'pattern_1',
  'Agents read optional settings without a null check',
);
const RETRY = pattern('pattern_2', 'Agents retry without a delay');

const answer = (over: Partial<Found>): Found => ({
  data: undefined,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null,
  refetch: vi.fn(),
  ...over,
});

const detailOf = (each: PatternFromCorrectionsResponseDto): PatternDetail => ({
  source: 'corrections',
  pattern: each,
  filingBlock: null,
  mayChange: true,
  fixLandedAgain: null,
  corrections: [],
});

const INSIGHTS = '/w/acme/team/team_1/insights';

function Where() {
  const { search } = useLocation();
  return <output aria-label="Search">{search}</output>;
}

const opening = (at = `${INSIGHTS}?tab=patterns`) => {
  const router = createMemoryRouter(
    [
      {
        path: INSIGHTS,
        element: (
          <PatternPanelHost slug="acme" teamId="team_1">
            <PatternTable
              slug="acme"
              teamId="team_1"
              patterns={[NULL_CHECK, RETRY]}
            />
            <Where />
          </PatternPanelHost>
        ),
      },
    ],
    { initialEntries: [at] },
  );
  render(<RouterProvider router={router} />);
  return router;
};

const panel = () => screen.queryByRole('region', { name: 'Pattern' });

const shown = () => screen.getByRole('region', { name: 'Pattern' });

const row = (summary: string) => screen.getByRole('link', { name: summary });

const search = () => screen.getByRole('status', { name: 'Search' });

describe('PatternPanelHost', () => {
  beforeEach(() => {
    answers.clear();
    answers.set(NULL_CHECK.id, answer({ data: detailOf(NULL_CHECK) }));
    answers.set(RETRY.id, answer({ data: detailOf(RETRY) }));
  });

  it('opens a pattern beside the table from its row, names it in the URL and marks the row', async () => {
    opening();
    expect(panel()).toBeNull();

    await userEvent.click(row(NULL_CHECK.summary));

    expect(search()).toHaveTextContent('?tab=patterns&pattern=pattern_1');
    expect(
      within(shown()).getByRole('heading', {
        name: NULL_CHECK.summary,
      }),
    ).toBeInTheDocument();
    expect(row(NULL_CHECK.summary)).toHaveAttribute('aria-current', 'true');
    expect(row(RETRY.summary)).not.toHaveAttribute('aria-current');
  });

  it('opens the pattern a link names', () => {
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_2`);

    expect(
      within(shown()).getByRole('heading', {
        name: RETRY.summary,
      }),
    ).toBeInTheDocument();
    expect(row(RETRY.summary)).toHaveAttribute('aria-current', 'true');
  });

  it('switches to another pattern in the same panel', async () => {
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_1`);

    await userEvent.click(row(RETRY.summary));

    expect(search()).toHaveTextContent('?tab=patterns&pattern=pattern_2');
    expect(screen.getAllByRole('region', { name: 'Pattern' })).toHaveLength(1);
    expect(
      within(shown()).getByRole('heading', {
        name: RETRY.summary,
      }),
    ).toBeInTheDocument();
    expect(row(NULL_CHECK.summary)).not.toHaveAttribute('aria-current');
    expect(row(RETRY.summary)).toHaveAttribute('aria-current', 'true');
  });

  it('closes from its button, drops the pattern from the URL and gives focus back to the row', async () => {
    opening();
    await userEvent.click(row(NULL_CHECK.summary));

    await userEvent.click(
      screen.getByRole('button', { name: 'Close the pattern' }),
    );

    expect(search()).toHaveTextContent('?tab=patterns');
    expect(search()).not.toHaveTextContent('pattern=');
    expect(row(NULL_CHECK.summary)).not.toHaveAttribute('aria-current');
    expect(row(NULL_CHECK.summary)).toHaveFocus();
    await waitFor(() => expect(panel()).toBeNull());
  });

  it('closes on Escape', async () => {
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_1`);

    await userEvent.keyboard('{Escape}');

    expect(search()).not.toHaveTextContent('pattern=');
    await waitFor(() => expect(panel()).toBeNull());
  });

  it('follows back and forward', async () => {
    const router = opening();
    await userEvent.click(row(NULL_CHECK.summary));
    await userEvent.click(row(RETRY.summary));

    await act(() => router.navigate(-1));
    expect(search()).toHaveTextContent('pattern=pattern_1');
    expect(row(NULL_CHECK.summary)).toHaveAttribute('aria-current', 'true');

    await act(() => router.navigate(-1));
    expect(search()).not.toHaveTextContent('pattern=');
    await waitFor(() => expect(panel()).toBeNull());

    await act(() => router.navigate(1));
    expect(
      within(shown()).getByRole('heading', {
        name: NULL_CHECK.summary,
      }),
    ).toBeInTheDocument();
  });

  it('grows a skeleton while the pattern loads', () => {
    answers.set(NULL_CHECK.id, answer({ isPending: true }));
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_1`);

    expect(
      within(shown()).getByRole('status', {
        name: 'Loading the pattern',
      }),
    ).toBeInTheDocument();
  });

  it('offers a retry when the pattern could not load', async () => {
    const refetch = vi.fn();
    answers.set(
      NULL_CHECK.id,
      answer({ error: new Error('down'), errorUpdateCount: 1, refetch }),
    );
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_1`);

    await userEvent.click(
      within(shown()).getByRole('button', { name: 'Try again' }),
    );

    expect(refetch).toHaveBeenCalled();
  });

  it('says the pattern is gone when no pattern has the id', () => {
    answers.set(
      'pattern_unknown',
      answer({ error: { status: 404 }, errorUpdateCount: 1 }),
    );
    opening(`${INSIGHTS}?tab=patterns&pattern=pattern_unknown`);

    expect(
      within(shown()).getByText('This pattern is gone'),
    ).toBeInTheDocument();
  });
});
