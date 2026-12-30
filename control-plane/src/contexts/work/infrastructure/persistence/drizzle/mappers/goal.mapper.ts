import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';
import type { goal } from '@work/infrastructure/persistence/drizzle/schemas/goal.schema';

type Row = typeof goal.$inferSelect;

const termsOf = (
  doneWhen: string,
  lineIds: readonly string[],
  dollars: number,
): GoalTerms =>
  GoalTerms.of({
    doneWhen: GoalText.of('what done means', doneWhen),
    lines: lineIds.map((each) => LineId.of(each)),
    budget: GoalBudget.of(dollars),
  });

const wantedOf = (row: Row): GoalTerms | null => {
  const { wantedDoneWhen, wantedLineIds, wantedBudgetDollars } = row;

  if (wantedDoneWhen === null) {
    return null;
  }

  if (wantedLineIds === null || wantedBudgetDollars === null) {
    throw new InconsistentStateError('goal', 'wants only some of its terms');
  }

  return termsOf(wantedDoneWhen, wantedLineIds, wantedBudgetDollars);
};

export const GoalRowMapper = {
  toDomain(row: Row): Goal {
    return Goal.rehydrate({
      id: GoalId.of(row.id),
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      agent: AgentId.of(row.agentId),
      chatId: ChatId.of(row.chatId),
      proposedBy: RunId.of(row.proposedByRunId),
      title: GoalTitle.rehydrate(row.title),
      terms: termsOf(row.doneWhen, row.lineIds, row.budgetDollars),
      wantedTerms: wantedOf(row),
      plan: GoalText.of('a plan', row.plan),
      state: row.state,
      approvedBy:
        row.approvedById === null ? null : UserId.of(row.approvedById),
      report: row.report === null ? null : GoalText.of('a report', row.report),
      proposedAt: row.proposedAt,
      endedAt: row.endedAt,
      version: row.version,
    });
  },

  // What can change after it was proposed.
  changing(
    goal: Goal,
  ): Omit<
    Row,
    | 'id'
    | 'workspaceId'
    | 'teamId'
    | 'agentId'
    | 'chatId'
    | 'proposedByRunId'
    | 'title'
    | 'proposedAt'
    | 'version'
  > {
    return {
      doneWhen: goal.terms.doneWhen.value,
      lineIds: goal.terms.lines.map((each) => each.value),
      budgetDollars: goal.terms.budget.dollars,
      wantedDoneWhen: goal.wantedTerms?.doneWhen.value ?? null,
      wantedLineIds: goal.wantedTerms?.lines.map((each) => each.value) ?? null,
      wantedBudgetDollars: goal.wantedTerms?.budget.dollars ?? null,
      plan: goal.plan.value,
      state: goal.state,
      approvedById: goal.approvedBy?.value ?? null,
      report: goal.report?.value ?? null,
      endedAt: goal.endedAt,
    };
  },
};
