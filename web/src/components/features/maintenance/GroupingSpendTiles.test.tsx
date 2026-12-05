import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GroupingSpendTiles } from '@/components/features/maintenance/GroupingSpendTiles';
import { formatMonth } from '@/lib/date-format';
import type { GroupingSpend } from '@/lib/maintenance';

const found = vi.hoisted(() => ({
  data: undefined as GroupingSpend | undefined,
  isPending: false,
  isError: false,
}));

vi.mock('@/hooks/api/useMaintenance', () => ({
  useGroupingSpend: () => ({
    ...found,
    isFetching: false,
    errorUpdateCount: found.isError ? 1 : 0,
    error: found.isError ? new Error('down') : null,
    refetch: vi.fn(),
  }),
}));

const SPEND: GroupingSpend = {
  month: '2026-12',
  spentUsd: 0.03,
  capUsd: 5,
  unpriced: 0,
  estimated: 0,
  lines: 1,
  heldTasks: 0,
  heldUntil: null,
};

describe('GroupingSpendTiles', () => {
  it('shows the spend and the cap once, as the team’s, for all its lines', () => {
    found.data = SPEND;
    found.isPending = false;
    found.isError = false;
    render(<GroupingSpendTiles teamId="team_1" />);

    expect(
      screen.getByRole('heading', { name: /Grouping spend/ }),
    ).toHaveTextContent('For the team, all lines');
    const tiles = screen.getByLabelText('Grouping spend of the team');
    expect(within(tiles).getByText('$0.03')).toBeInTheDocument();
    expect(within(tiles).getByText('$5.00')).toBeInTheDocument();
    expect(within(tiles).getByText('One cap for the team')).toBeInTheDocument();
    expect(
      within(tiles).getByText(
        `On every line of the team, ${formatMonth('2026-12')}`,
      ),
    ).toBeInTheDocument();
    expect(within(tiles).queryByText(/2026-12/)).not.toBeInTheDocument();
  });

  it('says the spend could not load', () => {
    found.data = undefined;
    found.isPending = false;
    found.isError = true;
    render(<GroupingSpendTiles teamId="team_1" />);

    expect(screen.getByText(/The grouping spend/)).toBeInTheDocument();
  });

  it('says how many sessions had no price, in the spend tooltip', () => {
    found.data = { ...SPEND, unpriced: 2 };
    found.isPending = false;
    found.isError = false;
    render(<GroupingSpendTiles teamId="team_1" />);

    expect(
      screen.getByText(
        'Spotlight groups corrections with a model. All lines of the team share this spend. 2 sessions had no price in dollars. Spotlight charged a set rate for them.',
      ),
    ).toBeInTheDocument();
  });
});
