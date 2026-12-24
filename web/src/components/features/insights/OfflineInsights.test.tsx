import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InsightsPeriodPicker } from '@/components/features/insights/InsightsPeriodPicker';
import { InsightsReadAt } from '@/components/features/insights/InsightsReadAt';
import { TeamInsights } from '@/components/features/insights/TeamInsights';
import { queriesOfView } from '@/hooks/api/insightsQueries';
import { linesQuery } from '@/hooks/api/useLines';
import type { InsightsView } from '@/lib/insights';
import { required } from '@/lib/required';

vi.mock('@/components/features/insights/ToolsAndSkillsTab', () => ({
  ToolsAndSkillsTab: ({ period }: { period: string }) => (
    <p>The tools of {period}</p>
  ),
}));

const HOUR = 60 * 60_000;
const NOT_SAVED = 'Not saved in this browser';
const TOOLS: InsightsView = {
  tab: 'tools',
  period: '30d',
  filter: {},
  page: 1,
};

let client = new QueryClient();

const saved = (ages: readonly number[]) => {
  const queries = queriesOfView('team_1', TOOLS);

  for (const [index, age] of ages.entries()) {
    client.setQueryData(
      required(queries[index]).queryKey,
      {},
      { updatedAt: Date.now() - age },
    );
  }
};

const showing = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/?tab=tools']}>
        <InsightsReadAt teamId="team_1" view={TOOLS} />
        <InsightsPeriodPicker teamId="team_1" />
        <TeamInsights slug="acme" teamId="team_1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Insights without a connection', () => {
  beforeEach(() => {
    client = new QueryClient();
    client.setQueryData(linesQuery('team_1').queryKey, []);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the saved numbers with the age of the oldest', () => {
    saved([HOUR, 3 * HOUR]);
    showing();

    expect(screen.getByText('The tools of 30d')).toBeInTheDocument();
    expect(screen.getByText('Updated 3h ago')).toBeInTheDocument();
  });

  it('says that a view is not saved while one of its answers is missing', () => {
    saved([HOUR]);
    showing();

    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
  });

  it('shows no numbers of another period for one that is not saved', async () => {
    saved([HOUR, HOUR]);
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Time range' }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /Past 7 days/ }),
    );

    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.queryByText(/The tools of/)).not.toBeInTheDocument();
  });

  it('shows the view again, without an age, once the connection is back', () => {
    showing();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    expect(screen.getByText('The tools of 30d')).toBeInTheDocument();
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
  });
});
