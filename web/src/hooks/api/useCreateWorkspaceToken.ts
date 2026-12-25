import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { tokenKeys } from '@/hooks/api/useWorkspaceTokens';
import { createWorkspaceToken } from '@/lib/api';
import { refusalOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';
import type { TokenSpec } from '@/lib/token';

const WORKSPACE_TOKEN_HEADER = 'Spotlight-Workspace-Token';

export type CreatedWorkspaceToken = {
  name: string;
  token: string;
};

export function useCreateWorkspaceToken(
  workspaceId: string | undefined,
): UseMutationResult<CreatedWorkspaceToken, Error, TokenSpec> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['workspace-tokens', 'create'],
    meta: { quiet: true },
    mutationFn: async (spec: TokenSpec): Promise<CreatedWorkspaceToken> => {
      const { data, error, response } = await createWorkspaceToken({
        path: { workspaceId: required(workspaceId) },
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: spec,
      });

      const token = response?.headers.get(WORKSPACE_TOKEN_HEADER);

      if (data && nonEmpty(token)) {
        return { name: data.name, token };
      }

      if (response?.status === 409) {
        throw new Error(
          t('common.useCreateWorkspaceToken.tokenExists', { name: spec.name }),
        );
      }

      throw refusalOf(
        error,
        ['name'],
        t('common.useCreateWorkspaceToken.sorryTheTokenCouldntBe'),
      );
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: tokenKeys.forWorkspace(workspaceId),
      }),
  });
}
