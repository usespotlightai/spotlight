import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  listWorkspaceTokens,
  type WorkspaceTokenResourceResponseDto,
} from '@/lib/api';
import { required } from '@/lib/required';

export const tokenKeys = {
  forWorkspace: (workspaceId?: string) =>
    ['workspace-tokens', workspaceId ?? null] as const,
};

export const readWorkspaceTokens = async (
  workspaceId: string | undefined,
  signal?: AbortSignal,
): Promise<WorkspaceTokenResourceResponseDto[]> => {
  const { data } = await listWorkspaceTokens({
    path: { workspaceId: required(workspaceId) },
    signal,
    throwOnError: true,
  });
  return data.items;
};

export function useWorkspaceTokens(
  workspaceId: string | undefined,
): UseQueryResult<WorkspaceTokenResourceResponseDto[]> {
  return useQuery({
    queryKey: tokenKeys.forWorkspace(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => readWorkspaceTokens(workspaceId),
  });
}
