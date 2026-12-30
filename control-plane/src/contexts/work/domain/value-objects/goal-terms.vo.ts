import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';
import type { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import type { GoalText } from '@work/domain/value-objects/goal-text.vo';

// What a person approves: what done means, where the agent may start tasks, and what they may cost.
export class GoalTerms {
  private readonly kind = 'goal-terms';

  private constructor(
    readonly doneWhen: GoalText,
    readonly lines: readonly LineId[],
    readonly budget: GoalBudget,
  ) {}

  static of(input: {
    readonly doneWhen: GoalText;
    readonly lines: readonly LineId[];
    readonly budget: GoalBudget;
  }): GoalTerms {
    const lines = input.lines.filter(
      (each, at) => input.lines.findIndex((other) => other.equals(each)) === at,
    );

    if (lines.length === 0) {
      throw new InvalidGoalError('needs at least one line');
    }

    return new GoalTerms(input.doneWhen, lines, input.budget);
  }

  covers(line: LineId): boolean {
    return this.lines.some((each) => each.equals(line));
  }

  equals(other: GoalTerms): boolean {
    return (
      this.doneWhen.equals(other.doneWhen) &&
      this.budget.equals(other.budget) &&
      this.lines.length === other.lines.length &&
      this.lines.every((each) => other.covers(each))
    );
  }
}
