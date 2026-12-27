import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { byAgent, toAgent } from '@/lib/agent-note';
import { listTaskNotes, type NoteResponseDto } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const POLL_MS = 10_000;
const LAST_POSITION = 2_147_483_647;

export const agentNoteKeys = {
  onTask: (taskId: string) => ['agent-notes', taskId] as const,
};

/** What people and the named agents wrote to each other on a task, oldest first. */
export function useAgentNotes(
  teamId: string | undefined,
  taskId: string,
): UseQueryResult<NoteResponseDto[]> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: agentNoteKeys.onTask(taskId),
    enabled: nonEmpty(teamId),
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      const { data } = await listTaskNotes({
        path: { teamId: required(teamId), taskId },
        query: { from: 0, to: LAST_POSITION },
        signal,
        throwOnError: true,
      });
      return data.filter((note) => byAgent(note) || toAgent(note));
    },
  });
}
