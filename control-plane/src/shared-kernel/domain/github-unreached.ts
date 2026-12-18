// What the git proxy tells git when GitHub sent no answer, so a run's failure can say Spotlight, not the repository, was cut off (R11-P1-94).
export const GITHUB_UNREACHED = 'Spotlight could not reach GitHub.';

const SAID = /\bSpotlight could not reach GitHub\b/;

export const saysGitHubUnreached = (text: string | null): boolean =>
  text !== null && SAID.test(text);
