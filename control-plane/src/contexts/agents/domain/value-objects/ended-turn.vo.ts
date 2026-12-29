import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type {
  WakeUpResult,
  WakeUpState,
} from '@agents/domain/value-objects/wake-up-state';

/** A wake-up that a routine asked for, as far as it got. */
export interface RoutineWakeUp {
  readonly id: WakeUpId;
  readonly state: WakeUpState;
  readonly outcome: WakeUpResult | null;
}

/** How a turn of a routine ended. One without a run, or whose run or conversation got lost, failed. */
export class EndedTurn {
  private readonly kind = 'ended-turn';

  private constructor(
    readonly wakeUp: WakeUpId,
    readonly result: WakeUpResult,
  ) {}

  static of(wakeUp: WakeUpId, result: WakeUpResult): EndedTurn {
    return new EndedTurn(wakeUp, result);
  }

  /** The turns up to the first that is still open, so that none is passed over. A refused wake-up was no turn. */
  static upToOpen(oldestFirst: readonly RoutineWakeUp[]): readonly EndedTurn[] {
    const ended: EndedTurn[] = [];

    for (const { id, state, outcome } of oldestFirst) {
      switch (state) {
        case 'waiting':
        case 'admitted':
        case 'started':
          return ended;
        case 'refused':
          break;
        case 'ended':
        case 'lapsed':
        case 'cancelled':
          ended.push(EndedTurn.of(id, outcome ?? 'failed'));
      }
    }

    return ended;
  }

  equals(other: EndedTurn): boolean {
    return (
      other instanceof EndedTurn &&
      this.wakeUp.equals(other.wakeUp) &&
      this.result === other.result
    );
  }
}
