const TOKEN_MS = 30_000;

const HOOKS_MS = 60_000;

// Three tries of 30 s, with 1.25 s of waits between them.
const GITHUB_MS = 3 * 30_000 + 1_250;

/**
 * How long opening a pull request takes when each of its usual calls is as slow as it can be: the installation token,
 * the pull-request.opening hooks, what the branch changes (`changedOn`) and the opening (`open`).
 *
 * It can take longer, 546 s at worst, when GitHub fails on every call. A task that names no base has the default branch
 * read before each of the last two, and an opening that GitHub refuses has the open pull requests listed.
 */
export const LONGEST_OPENING_MS = TOKEN_MS + HOOKS_MS + 2 * GITHUB_MS;
