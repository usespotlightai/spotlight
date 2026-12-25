import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { runnerPoolKeys } from '@/hooks/api/useRunnerPools';
import { createRunnerPool } from '@/lib/api';
import { refusalOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

const POOL_TOKEN_HEADER = 'Spotlight-Pool-Token';

type CreatedRunnerPool = {
  key: string;
  token: string;
};

export function useCreateRunnerPool(
  workspaceId: string,
): UseMutationResult<CreatedRunnerPool, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['runner-pools', 'create'],
    meta: { quiet: true },
    mutationFn: async (key: string): Promise<CreatedRunnerPool> => {
      const { data, error, response } = await createRunnerPool({
        path: { workspaceId },
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { key },
      });

      const token = response?.headers.get(POOL_TOKEN_HEADER);

      if (data && nonEmpty(token)) {
        return { key: data.key, token };
      }

      if (response?.status === 409) {
        throw new Error(t('common.useCreateRunnerPool.poolExists', { key }));
      }

      throw refusalOf(
        error,
        ['key'],
        t('common.useCreateRunnerPool.sorryThePoolCouldntBe'),
      );
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: runnerPoolKeys.forWorkspace(workspaceId),
      }),
  });
}
