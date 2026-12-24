import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { usePrefetchInsightsTab } from '@/hooks/api/usePrefetchInsightsTab';

it('asks for one answer when a tab is hovered', () => {
  const client = new QueryClient();
  const query = vi.spyOn(client, 'query').mockResolvedValue(undefined);
  const { result } = renderHook(() => usePrefetchInsightsTab('team_1', '30d'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });

  result.current('stations');

  expect(query.mock.calls.map(([asked]) => asked.queryKey)).toEqual([
    ['insights', 'stations', 'team_1', '30d'],
  ]);
});
