import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  LINE,
  PEOPLE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';

export const GOAL_TERMS = GoalTerms.of({
  doneWhen: GoalText.of('what done means', 'Nobody is locked out.'),
  lines: [LINE.id],
  budget: GoalBudget.of(50),
});

export const proposedGoal = (agent = AgentId.of('agent_juno')): Goal => {
  const goal = Goal.propose({
    id: GoalId.of('goal_1'),
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent,
    chatId: ChatId.of('chat_1'),
    proposedBy: RunId.of('run_1'),
    title: GoalTitle.of('Fix sign-in'),
    terms: GOAL_TERMS,
    plan: GoalText.of('a plan', 'First the login.'),
    at: START,
  });
  goal.pullEvents();

  return goal;
};

export const approvedGoal = (agent = AgentId.of('agent_juno')): Goal => {
  const goal = proposedGoal(agent).approve(GOAL_TERMS, PEOPLE.leon, START);
  goal.pullEvents();

  return goal;
};
