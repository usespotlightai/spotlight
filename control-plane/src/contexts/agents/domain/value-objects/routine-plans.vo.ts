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

    throw new InvalidAgentError(['routines'], this.whyNotMore());
  }

  equals(other: RoutinePlans): boolean {
    return (
      other instanceof RoutinePlans &&
      this.planned === other.planned &&
      this.declared === other.declared
    );
  }

  private whyNotMore(): string {
    const most = Math.max(MOST - this.planned, this.declared);

    if (this.planned + this.declared > MOST) {
      return `must be at most ${most}, as many as now. An agent can have ${MOST} routines and follow-ups`;
    }

    return this.planned === 0
      ? `must be at most ${most}`
      : `must be at most ${most}. An agent can have ${MOST} routines and follow-ups, and this one already has ${this.planned} from the app. Declare fewer, or cancel some in the app. Only the person in a private chat can cancel what’s planned there`;
  }
}
