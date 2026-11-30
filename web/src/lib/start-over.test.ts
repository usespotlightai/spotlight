import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { forgetQueryCache } from '@/lib/query-cache';
import { startOver } from '@/lib/start-over';

vi.mock('@/lib/query-cache', () => ({
  forgetQueryCache: vi.fn(async () => undefined),
}));

describe('startOver', () => {
  it('clears the data in memory and the saved cache, then reloads', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['workspaces'], '<html>502</html>');
    const reload = vi.fn();

    await startOver(queryClient, { location: { reload } });

    expect(queryClient.getQueryData(['workspaces'])).toBeUndefined();
    expect(forgetQueryCache).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });
});
