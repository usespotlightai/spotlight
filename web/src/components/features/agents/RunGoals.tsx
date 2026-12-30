import { GoalCard } from '@/components/features/agents/GoalCard';
import { useGoals } from '@/hooks/api/useGoals';

type RunGoalsProps = {
  teamId: string;
  runId: string;
  // The agent whose run it is.
  name: string;
  threadId?: string;
};

/** The goals that a run of an agent proposed. */
export function RunGoals({ teamId, runId, name, threadId }: RunGoalsProps) {
  const { data: goals = [] } = useGoals(teamId);

  return goals
    .filter((goal) => goal.runId === runId)
    .map((goal) => (
      <GoalCard
        key={goal.id}
        teamId={teamId}
        goal={goal}
        name={name}
        threadId={threadId}
      />
    ));
}
