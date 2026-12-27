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

    onSuccess: (stack) => {
      for (const queryKey of LISTS) {
        queryClient.setQueriesData<ChangeStacks>(
          { queryKey },
          (stacks) => stacks && replacedIn(stacks, stack),
        );
      }

      return queryClient.invalidateQueries({
        queryKey: taskChangeStackKeys.ofTasks,
      });
    },

    // Somebody else may have been first, and then the page shows that it generates.
    onError: () =>
      Promise.all(
        LISTS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}
