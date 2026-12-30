import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';

const HIGHEST = 999_999;

// What the runs of the tasks of a goal may cost together, in whole US dollars.
export class GoalBudget {
  private readonly kind = 'goal-budget';

  private constructor(readonly dollars: number) {}

  static of(dollars: number): GoalBudget {
    if (!Number.isInteger(dollars) || dollars < 1 || dollars > HIGHEST) {
      throw new InvalidGoalError(
        `needs a budget of 1 to ${HIGHEST} whole dollars`,
      );
    }

    return new GoalBudget(dollars);
  }

  isUsedUpBy(spentDollars: number): boolean {
    return spentDollars >= this.dollars;
  }

  equals(other: GoalBudget): boolean {
    return other instanceof GoalBudget && this.dollars === other.dollars;
  }
}
