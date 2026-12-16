import { useQuery } from '@tanstack/react-query';

import { newerBuildServed } from '@/lib/app-update';

const CHECK_EVERY_MS = 5 * 60 * 1000;

export function useNewerBuild(): boolean {
  const { data } = useQuery({
    queryKey: ['app', 'newer-build'],
    queryFn: () => newerBuildServed(),
    enabled: import.meta.env.PROD,
    staleTime: CHECK_EVERY_MS,
    refetchInterval: CHECK_EVERY_MS,
    refetchOnWindowFocus: true,
    retry: false,
    meta: { persist: false },
  });

  return data === true;
}
