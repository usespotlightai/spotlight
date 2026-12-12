// What a pattern's mistake is in: the change the agents made to the repository, the pull request's own text (its title, description or labels), or only the branch's merge with its base: it conflicts with work the base branch holds.
export const PATTERN_CONCERNS = [
  'change',
  'pull-request',
  'base-conflict',
] as const;

export type PatternConcern = (typeof PATTERN_CONCERNS)[number];
