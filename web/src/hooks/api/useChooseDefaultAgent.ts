import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { lineKeys } from '@/hooks/api/useLines';
import { chooseDefaultAgent, type LineResponseDto } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type Choice = {
  lineId: string;
  // The key of the agent. Null for none.
  agent: string | null;
};

/** Saves which agent looks after a line. It shows at once, and goes back when it could not be saved. */
export function useChooseDefaultAgent(
  teamId: string,
): UseMutationResult<void, Error, Choice, string | null> {
  const queryClient = useQueryClient();
  const queryKey = lineKeys.forTeam(teamId);
  const show = ({ lineId, agent }: Choice) =>
    queryClient.setQueryData<LineResponseDto[]>(queryKey, (lines) =>
      lines?.map((line) =>
        line.id === lineId ? { ...line, defaultAgent: agent } : line,
      ),
    );

  return useMutation({
    meta: { optimistic: true },
    mutationFn: async ({ lineId, agent }: Choice) => {
      const { response } = await chooseDefaultAgent({
        path: { teamId, lineId },
        body: { agent },
        throwOnError: true,
      });
      void refreshAfterWrite(queryClient, response, [queryKey]);
    },
    onMutate: async (choice) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient
        .getQueryData<LineResponseDto[]>(queryKey)
        ?.find((line) => line.id === choice.lineId)?.defaultAgent;
      show(choice);
      return before ?? null;
    },
    onError: (_error, { lineId }, before) => {
      show({ lineId, agent: before ?? null });
      // Another person can have changed the line meanwhile.
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}
