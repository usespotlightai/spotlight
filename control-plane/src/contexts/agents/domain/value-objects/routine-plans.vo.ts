import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';

const MOST = 50;

/** How many routines and follow-ups an agent has: those planned in the app, and those that Terraform declares. */
export class RoutinePlans {
  private readonly kind = 'routine-plans';

  private constructor(
    private readonly planned: number,
    private readonly declared: number,
  ) {}

  static of(has: { planned: number; declared: number }): RoutinePlans {
    return new RoutinePlans(has.planned, has.declared);
  }

  assertRoomForOne(): void {
    if (this.planned + this.declared >= MOST) {
      throw new TooManyRoutinesError(MOST);
    }
  }

  /** An agent that has too many already keeps them, but Terraform cannot declare more than it did before. */
  assertMayDeclare(routines: number): void {
    if (routines <= this.declared || this.planned + routines <= MOST) {
      return;
    }

    throw new InvalidAgentError(
      ['routines'],
      this.planned === 0
        ? `must be at most ${MOST}`
        : `must be at most ${Math.max(MOST - this.planned, this.declared)}. An agent can have ${MOST} routines and follow-ups, and ${this.planned} of this one were planned in the app. Declare fewer, or cancel some in the app`,
    );
  }

  equals(other: RoutinePlans): boolean {
    return (
      other instanceof RoutinePlans &&
      this.planned === other.planned &&
      this.declared === other.declared
    );
  }
}
