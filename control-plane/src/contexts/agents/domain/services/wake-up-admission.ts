import type {
  AgentSpend,
  Room,
} from '@agents/domain/aggregates/agent-spend.aggregate';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpRefusal } from '@agents/domain/value-objects/wake-up-state';
import { firstOf } from '@shared-kernel/domain/item-at';

/** What a person asked for goes first, and neither a pause nor the ceiling holds it back. A look back goes last. */
export const WakeUpAdmission = {
  /**
   * The one that goes next, from those that wait, oldest first. What a person asked for goes first, then a question of a
   * task, then the rest, and a look back last.
   */
  nextOf(waiting: readonly WakeUp[]): WakeUp | null {
    return (
      waiting.find((each) => each.isAnswer) ??
      waiting.find((each) => each.hasQuestion) ??
      waiting.find((each) => !each.isLookBack) ??
      firstOf(waiting) ??
      null
    );
  },

  /** Why it may not go, when something stops what the agent does by itself. */
  refusal(
    stopping: WakeUpRefusal | null,
    askedByPerson: boolean,
  ): WakeUpRefusal | null {
    return askedByPerson ? null : stopping;
  },

  /**
   * Whether it is refused before it waits. A look back waits for its turn, so that whoever hears of its refusal hears
   * why.
   */
  turnsAway(stopping: WakeUpRefusal | null, cause: WakeUpCause): boolean {
    return (
      !cause.isLookBack &&
      WakeUpAdmission.refusal(stopping, cause.isByPerson) !== null
    );
  },

  /** The last part of the ceiling is kept for questions of tasks. What shares a wake-up with one goes with it. */
  room(
    wakeUp: WakeUp,
    spend: AgentSpend,
    { monthlyCeiling }: Pick<Agent, 'monthlyCeiling'>,
  ): Room {
    if (wakeUp.isAnswer) {
      return 'yes';
    }

    return wakeUp.isOwnWork
      ? spend.roomForOwnWork(monthlyCeiling, wakeUp.id.value)
      : spend.roomUnder(monthlyCeiling, wakeUp.id.value);
  },

  /** Whether it may go now: its cost is reserved in this month, and still fits. Only people: nothing is counted. */
  mayGo(
    wakeUp: WakeUp,
    spend: AgentSpend | null,
    agent: Pick<Agent, 'monthlyCeiling'>,
  ): boolean {
    return (
      !wakeUp.isCharged ||
      (spend !== null &&
        spend.holds(wakeUp.id.value) &&
        WakeUpAdmission.room(wakeUp, spend, agent) === 'yes')
    );
  },
};
