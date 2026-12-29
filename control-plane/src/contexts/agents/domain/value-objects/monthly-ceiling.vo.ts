import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';

const HIGHEST = 999_999;

/** What an agent may spend in a calendar month on work that nobody asked for, in whole US dollars. */
export class MonthlyCeiling {
  private readonly kind = 'monthly-ceiling';

  private constructor(readonly dollars: number) {}

  static of(dollars: number): MonthlyCeiling {
    if (!Number.isInteger(dollars) || dollars < 1 || dollars > HIGHEST) {
      throw new InvalidAgentError(
        ['monthlyCeiling'],
        `must be a whole number of dollars from 1 to ${HIGHEST}`,
      );
    }

    return new MonthlyCeiling(dollars);
  }

  static get byDefault(): MonthlyCeiling {
    return new MonthlyCeiling(50);
  }

  equals(other: MonthlyCeiling): boolean {
    return other instanceof MonthlyCeiling && this.dollars === other.dollars;
  }
}
