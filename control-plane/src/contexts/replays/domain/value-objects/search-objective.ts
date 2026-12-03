// pattern: fewer runs show the pattern the search was asked to fix, with no loss in success.
export const SEARCH_OBJECTIVES = ['success', 'cost', 'pattern'] as const;

export type SearchObjective = (typeof SEARCH_OBJECTIVES)[number];
