import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';

const MOST = 50;

/** How many routines and follow-ups an agent has when it gets another one. */
export class RoutinePlans {
  private readonly kind = 'routine-plans';

  private constructor(private readonly running: number) {}

  static of(running: number): RoutinePlans {
    return new RoutinePlans(running);
  }

  assertRoomForOne(): void {
    if (this.running >= MOST) {
      throw new TooManyRoutinesError(MOST);
    }
  }

  equals(other: RoutinePlans): boolean {
    return other instanceof RoutinePlans && this.running === other.running;
  }
}
