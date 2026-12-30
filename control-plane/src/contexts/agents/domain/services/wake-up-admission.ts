import type {
  AgentSpend,
  Room,
} from '@agents/domain/aggregates/agent-spend.aggregate';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import {
  OTHER_LANE,
  QUESTION_LANES,
  type WakeUpLane,
} from '@agents/domain/value-objects/wake-up-lane';
import type { WakeUpRefusal } from '@agents/domain/value-objects/wake-up-state';

export interface NextWakeUp {
  readonly wakeUp: WakeUp;
  readonly lane: WakeUpLane;
}

const rankOf = (wakeUp: WakeUp): number => {
  if (wakeUp.isAnswer) {
    return 0;
  }

  if (wakeUp.hasQuestion) {
    return 1;
  }

  return wakeUp.isLookBack ? 3 : 2;
};

// A question never takes the lane of the other work, so neither holds the other back. Only one that a person waits for too
// takes it, when all lanes of questions are taken.
const laneFor = (
  wakeUp: WakeUp,
  taken: ReadonlySet<WakeUpLane | null>,
): WakeUpLane | null => {
  const ofQuestions = wakeUp.hasQuestion
    ? QUESTION_LANES.find((each) => !taken.has(each))
    : undefined;

  if (ofQuestions !== undefined) {
    return ofQuestions;
  }

  const mayTakeOther = wakeUp.isAnswer || !wakeUp.hasQuestion;

  return mayTakeOther && !taken.has(OTHER_LANE) ? OTHER_LANE : null;
};

/** What a person asked for goes first, and neither a pause nor the ceiling holds it back. A look back goes last. */
export const WakeUpAdmission = {
  /**
   * The one that goes next, from those that wait, oldest first. What a person asked for goes first, then a question of a
   * task, then the rest, and a look back last. It needs a free lane, and its place: a chat has one run at a time. One that
   * has to wait keeps its place from those after it.
   */
  nextOf(
    waiting: readonly WakeUp[],
    inFlight: readonly WakeUp[],
  ): NextWakeUp | null {
    const lanes = new Set(inFlight.map((each) => each.lane));
    const places = new Set(inFlight.map((each) => each.place.key));

    // The order of two of the same rank stays, so the oldest goes first.
    for (const wakeUp of [...waiting].sort((a, b) => rankOf(a) - rankOf(b))) {
      const lane = laneFor(wakeUp, lanes);

      if (lane !== null && !places.has(wakeUp.place.key)) {
        return { wakeUp, lane };
      }

      // It has to wait, so what comes after it in its place does too.
      places.add(wakeUp.place.key);
    }

    return null;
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
