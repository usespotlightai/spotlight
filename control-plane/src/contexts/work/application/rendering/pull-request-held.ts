const clockTime = (at: Date): string => `${at.toISOString().slice(11, 16)} UTC`;

/** What a run hears when GitHub's API limit kept its pull request from opening. */
export const pullRequestHeld = (until: Date): string =>
  `GitHub's API limit resets at ${clockTime(until)}; Spotlight opens this pull request then, so hand over as usual.`;
