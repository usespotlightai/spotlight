import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PatternsTab } from '@/components/features/maintenance/PatternsTab';

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      { id: 'line_1', name: 'Delivery' },
      { id: 'line_2', name: 'Incidents' },
    ],
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/components/features/maintenance/GroupingSpendTiles', () => ({
  GroupingSpendTiles: () => <h2>Grouping spend</h2>,
}));

vi.mock('@/components/features/maintenance/LinePatterns', () => ({
  LinePatterns: ({ name }: { name: string }) => <h2>{name}</h2>,
}));

describe('PatternsTab', () => {
  it('shows the grouping spend once, above the lines', () => {
    render(<PatternsTab slug="acme" teamId="team_1" />);

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Grouping spend', 'Delivery', 'Incidents']);
  });
});
