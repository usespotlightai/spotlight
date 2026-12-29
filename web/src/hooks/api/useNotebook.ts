import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import {
  listNotebookRevisions,
  type NotebookResponseDto,
  type NotebookRevisionResponseDto,
  readNotebook,
  readNotebookRevision,
} from '@/lib/api';
import { required } from '@/lib/required';

export function useNotebook(
  agentId: string,
): UseQueryResult<NotebookResponseDto> {
  return useQuery({
    queryKey: agentKeys.notebook(agentId),
    queryFn: async ({ signal }) => {
      const { data } = await readNotebook({
        path: { agentId },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

/** Who changed the notebook and when, newest first. */
export function useNotebookRevisions(
  agentId: string,
): UseQueryResult<NotebookRevisionResponseDto[]> {
  return useQuery({
    queryKey: agentKeys.notebookRevisions(agentId),
    queryFn: async ({ signal }) => {
      const { data } = await listNotebookRevisions({
        path: { agentId },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

/** The notebook as it was. Nothing is read without a revision. */
export function useNotebookRevision(
  agentId: string,
  revision: number | null,
): UseQueryResult<NotebookResponseDto> {
  return useQuery({
    queryKey: agentKeys.notebookRevision(agentId, revision ?? 0),
    enabled: revision !== null,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      const { data } = await readNotebookRevision({
        path: { agentId, revision: required(revision) },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}
