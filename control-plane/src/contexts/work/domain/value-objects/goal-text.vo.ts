import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';

const MAX_GOAL_TEXT = 8000;

// What done means, the plan, or the report of a goal, as Markdown.
export class GoalText {
  private constructor(readonly value: string) {}

  static of(what: string, raw: string): GoalText {
    const text = raw.trim();

    if (text.length === 0) {
      throw new InvalidGoalError(`needs ${what}`);
    }

    if (Array.from(text).length > MAX_GOAL_TEXT) {
      throw new InvalidGoalError(
        `can have ${MAX_GOAL_TEXT} characters at most for ${what}`,
      );
    }

    return new GoalText(text);
  }

  equals(other: GoalText): boolean {
    return this.value === other.value;
  }
}
