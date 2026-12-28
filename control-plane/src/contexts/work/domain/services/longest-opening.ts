const TOKEN_MS = 30_000;

const HOOKS_MS = 60_000;

// Three calls of 30 s, with 1.25 s of waits between them.
const GITHUB_MS = 3 * 30_000 + 1_250;

/**
 * How long opening a pull request takes at worst: the installation token, the pull-request.opening hooks, what the
 * branch changes (`changedOn`) and the opening (`open`).
 */
export const LONGEST_OPENING_MS = TOKEN_MS + HOOKS_MS + 2 * GITHUB_MS;
