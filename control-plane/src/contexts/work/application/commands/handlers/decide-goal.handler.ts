import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  DecideGoalCommand,
  GoalDecision,
  SeenGoalTerms,
} from '@work/application/commands/decide-goal.command';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import { UnknownGoalError } from '@work/domain/exceptions/unknown-goal.error';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';

const termsOf = (seen: SeenGoalTerms): GoalTerms =>
  GoalTerms.of({
    doneWhen: GoalText.of('what done means', seen.doneWhen),
    lines: seen.lineIds.map((each) => LineId.of(each)),
    budget: GoalBudget.of(seen.budgetDollars),
  });

const decided = (
  goal: Goal,
  decision: GoalDecision,
  by: UserId,
  at: Date,
): Goal => {
  switch (decision.kind) {
    case 'approve':
      return goal.approve(termsOf(decision.terms), by, at);
    case 'approve-terms':
      return goal.approveTerms(termsOf(decision.terms), by, at);
    case 'dismiss':
      return goal.dismiss(by, at);
    case 'dismiss-terms':
      return goal.dismissTerms(by, at);
    case 'stop':
      return goal.stop(by, at);
    case 'reopen':
      return goal.reopen(by, at);
  }
};

export class DecideGoalHandler implements CommandHandlerPort<
  DecideGoalCommand,
  void
> {
  constructor(
    private readonly goals: GoalRepository,
    private readonly access: WorkAccess,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DecideGoalCommand): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const unknown = () => new UnknownGoalError(command.goalId);
        const goal = await this.goals.find(GoalId.of(command.goalId));
        const by = UserId.of(command.decidedBy);

        if (goal?.teamId.value !== command.teamId) {
          throw unknown();
        }

        (await this.access.standingOn(goal.teamId, by)).assertActsOnTasks(
          unknown,
        );
        await this.goals.save(
          decided(goal, command.decision, by, this.clock.now()),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
