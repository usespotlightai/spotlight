export const SEARCH_STATES = [
  'seeding',
  'searching',
  'holding-out',
  'waiting',
  'finished',
  'stopped',
] as const;

export type SearchState = (typeof SEARCH_STATES)[number];
