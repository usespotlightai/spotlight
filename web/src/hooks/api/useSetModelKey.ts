import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { onboardingKeys } from '@/hooks/api/useOnboarding';
import { secretKeys } from '@/hooks/api/useWorkspaceSecrets';
import { setWorkspaceModelKey } from '@/lib/api';
import { required } from '@/lib/required';

export function useSetModelKey(
  slug: string | undefined,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['workspace-model-key', 'set'],
    // The cache keeps what was sent, here the key, for as long as it keeps the mutation.
    gcTime: 0,
    meta: { quiet: true },
    mutationFn: async (key: string) => {
      await setWorkspaceModelKey({
        path: { slug: required(slug) },
        body: { key },
        throwOnError: true,
      });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: onboardingKeys.all }),
        queryClient.invalidateQueries({
          queryKey: secretKeys.forWorkspace(slug),
        }),
      ]),
  });
}
