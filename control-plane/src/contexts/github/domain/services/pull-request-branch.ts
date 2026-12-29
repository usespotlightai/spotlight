export interface PullRequestHead {
  readonly ref: string | null;
  // Null when GitHub no longer has the fork, undefined when it did not say, and then the name counts.
  readonly repository: number | null | undefined;
}

const isFork = (
  { repository }: PullRequestHead,
  base: number | null,
): boolean =>
  repository === null || (repository !== undefined && repository !== base);

// Anyone can name a branch of their fork like a task's, so a fork's branch is no branch of the repository.
export const repositoryBranchOf = (
  head: PullRequestHead,
  base: number | null,
): string | null => (isFork(head, base) ? null : head.ref);

// Whether a commit is the latest of a branch of the repository. A branch that the repository does not have has none.
export const isLatest = (latest: string | null, commit: string): boolean =>
  latest === commit;

// Whether a commit is no longer the latest of its branch. A branch that is gone has no later commit.
export const replacedBy = (latest: string | null, commit: string): boolean =>
  latest !== null && latest !== commit;
