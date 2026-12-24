export interface PullRequestHead {
  readonly ref: string | null;
  // Null when GitHub no longer has the fork, undefined when it did not say.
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
