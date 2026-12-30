/**
 * What an agent works on by itself at the same time: three questions of tasks, and beside them one other thing. A lane
 * holds one wake-up, from the moment in which it is let go until it is over.
 */
export type WakeUpLane = 0 | 1 | 2 | 3;

export const OTHER_LANE: WakeUpLane = 0;

export const QUESTION_LANES: readonly WakeUpLane[] = [1, 2, 3];
