export const SERVER_START_OUTCOMES = ['started', 'running', 'opening'] as const;

export type ServerStartOutcome = (typeof SERVER_START_OUTCOMES)[number];
