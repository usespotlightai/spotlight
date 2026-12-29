import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';

export const MAX_GOAL_TITLE = 120;

const read = (raw: string): string => raw.replace(/\s+/gu, ' ').trim();

const tooLong = (title: string): boolean =>
  Array.from(title).length > MAX_GOAL_TITLE;

export class GoalTitle {
  private constructor(readonly value: string) {}

  static of(raw: string): GoalTitle {
    const title = read(raw);

    if (title.length === 0) {
      throw new InvalidGoalError('needs a title');
    }

    if (tooLong(title)) {
      throw new InvalidGoalError(
        `title can have ${MAX_GOAL_TITLE} characters at most`,
      );
    }

    return new GoalTitle(title);
  }

  static rehydrate(stored: string): GoalTitle {
    if (stored.length === 0 || read(stored) !== stored || tooLong(stored)) {
      throw new InconsistentStateError(
        'goal title',
        'breaks the rules it was made with',
      );
    }

    return new GoalTitle(stored);
  }

  equals(other: GoalTitle): boolean {
    return this.value === other.value;
  }
}
