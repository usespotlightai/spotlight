// Why Spotlight itself asks about a run that ended well. A run that asks and a failure have reasons of their own.
export const SPOTLIGHT_QUESTIONS = [
  'no-hand-over',
  'not-followed',
  'no-pull-request',
  'closed-pull-request',
  'failing-checks',
  'unread-checks',
] as const;

export type SpotlightQuestion = (typeof SPOTLIGHT_QUESTIONS)[number];
