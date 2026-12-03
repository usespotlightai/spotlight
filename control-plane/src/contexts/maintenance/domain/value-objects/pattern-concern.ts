// What a pattern's mistake is in: the change the agents made to the repository, or the pull request's own text (its title, description or labels).
export const PATTERN_CONCERNS = ['change', 'pull-request'] as const;

export type PatternConcern = (typeof PATTERN_CONCERNS)[number];
