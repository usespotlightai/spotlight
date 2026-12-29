export const ROUTINE_STATES = ['active', 'paused', 'finished'] as const;

export type RoutineState = (typeof ROUTINE_STATES)[number];
