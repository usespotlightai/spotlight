import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { goalKeys } from '@/hooks/api/useGoals';
import { inboxKeys } from '@/hooks/api/useInbox';
import { agentKeys } from '@/lib/agent-keys';
import {
  approveGoal,
  approveGoalTerms,
  dismissGoal,
  dismissGoalTerms,
  type GoalTermsResponseDto,
  reopenGoal,
  stopGoal,
} from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type GoalDecision =
  // The terms on the screen, so that nobody approves others.
  | {
      readonly kind: 'approve' | 'approve-terms';
      readonly terms: GoalTermsResponseDto;
    }
  | { readonly kind: 'dismiss' | 'dismiss-terms' | 'stop' | 'reopen' };

type DecideGoalInput = {
  teamId: string;
  goalId: string;
  decision: GoalDecision;
};

const sent = (
  path: { teamId: string; goalId: string },
  decision: GoalDecision,
) => {
  switch (decision.kind) {
    case 'approve':
      return approveGoal({ path, body: decision.terms, throwOnError: true });
    case 'approve-terms':
      return approveGoalTerms({
        path,
        body: decision.terms,
        throwOnError: true,
      });
    case 'dismiss':
      return dismissGoal({ path, throwOnError: true });
    case 'dismiss-terms':
      return dismissGoalTerms({ path, throwOnError: true });
    case 'stop':
      return stopGoal({ path, throwOnError: true });
    case 'reopen':
      return reopenGoal({ path, throwOnError: true });
  }
};

/** What a person decides on a goal of an agent. */
export function useDecideGoal(): UseMutationResult<
  void,
  Error,
  DecideGoalInput
> {
  const queryClient = useQueryClient();
  const touched = [goalKeys.all, inboxKeys.all, agentKeys.presences];

  return useMutation({
    mutationFn: async ({ decision, ...path }: DecideGoalInput) => {
      const { response } = await sent(path, decision);
      await refreshAfterWrite(queryClient, response, touched);
    },
    // It may have changed since it was shown.
    onError: () => queryClient.invalidateQueries({ queryKey: goalKeys.all }),
  });
}
