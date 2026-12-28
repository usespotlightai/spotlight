import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { changeStackKeys } from '@/hooks/api/useRunChangeStacks';
import { taskChangeStackKeys } from '@/hooks/api/useTaskChangeStack';
import {
  type ChangeStackResponseDto,
  generateChangeStackAgain,
} from '@/lib/api';
import { type ChangeStacks, replacedIn } from '@/lib/change-stack';

type GenerateStackAgainInput = {
  teamId: string;
  stackId: string;
};

const LISTS = [
  changeStackKeys.ofRuns,
  changeStackKeys.ofTasks,
  changeStackKeys.ofHeld,
];

export function useGenerateStackAgain(): UseMutationResult<
  ChangeStackResponseDto,
  Error,
  GenerateStackAgainInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, stackId }: GenerateStackAgainInput) => {
      const { data } = await generateChangeStackAgain({
        path: { teamId, stackId },
        throwOnError: true,
      });
      return data;
    },

    onSuccess: async (stack) => {
      // A read under way may be from before the click, and would show the failure again.
      await Promise.all(
        LISTS.map((queryKey) => queryClient.cancelQueries({ queryKey })),
      );

      for (const queryKey of LISTS) {
        queryClient.setQueriesData<ChangeStacks>(
          { queryKey },
          (stacks) => stacks && replacedIn(stacks, stack),
        );
      }

      // Also what was cancelled is read again, as a page may still wait for its first answer.
      await Promise.all(
        [...LISTS, taskChangeStackKeys.ofTasks].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },

    // Somebody else may have been first, and then the page shows that it generates.
    onError: () =>
      Promise.all(
        LISTS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}
