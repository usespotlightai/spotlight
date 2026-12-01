import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GroupingSpendTiles } from '@/components/features/maintenance/GroupingSpendTiles';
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
  });

  it('says the spend could not load', () => {
    found.data = undefined;
    found.isPending = false;
    found.isError = true;
    render(<GroupingSpendTiles teamId="team_1" />);

    expect(screen.getByText(/The grouping spend/)).toBeInTheDocument();
  });
});
