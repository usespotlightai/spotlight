import type { QueryClient } from '@tanstack/react-query';

import { forgetQueryCache } from '@/lib/query-cache';

// Saved data that breaks every page outlives "Try again": drop what is in
// memory and what is saved, then load the app again from the server.
export const startOver = async (
  queryClient: QueryClient | undefined,
  target: { readonly location: Pick<Location, 'reload'> } = window,
): Promise<void> => {
  queryClient?.clear();
  await forgetQueryCache();
  target.location.reload();
};
