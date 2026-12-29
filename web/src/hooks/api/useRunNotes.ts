import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { readRunNotes, type RunNotesResponseDto } from '@/lib/api';
import { required } from '@/lib/required';

export const runNotesKeys = {
  all: ['run-notes'] as const,
  forRun: (runId?: string) => ['run-notes', runId ?? null] as const,
};

const POLL_MS = 5_000;

export const runNotesQuery = (
  teamId?: string,
  runId?: string,
): SharedQuery<RunNotesResponseDto, ReturnType<typeof runNotesKeys.forRun>> =>
  queryOptions({
    queryKey: runNotesKeys.forRun(runId),
    enabled: Boolean(teamId) && Boolean(runId),
    queryFn: async () => {
      const { data } = await readRunNotes({
        path: { teamId: required(teamId), runId: required(runId) },
        throwOnError: true,
      });
      return data;
    },
  });

export function useRunNotes(
  teamId?: string,
  runId?: string,
): UseQueryResult<RunNotesResponseDto> {
  return useQuery({
    ...runNotesQuery(teamId, runId),
    refetchInterval: POLL_MS,
  });
}
