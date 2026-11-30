import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { listUsageLimits, type UsageLimitResponseDto } from '@/lib/api';

const POLL_MS = 60_000;

const usageLimitKeys = {
  forWorkspace: (slug: string) => ['usage-limits', slug] as const,
};

// The agent accounts whose usage limit paused the workspace's agent work, until they reset.
export function useUsageLimits(
  slug: string,
): UseQueryResult<UsageLimitResponseDto[]> {
  return useQuery({
    queryKey: usageLimitKeys.forWorkspace(slug),
    enabled: slug !== '',
    refetchInterval: POLL_MS,
    queryFn: async () => {
      const { data } = await listUsageLimits({
        path: { slug },
        throwOnError: true,
      });
      return data;
    },
  });
}
