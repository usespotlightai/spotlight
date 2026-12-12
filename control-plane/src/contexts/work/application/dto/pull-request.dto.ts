export interface OpenedPullRequest {
  readonly url: string;
}

/** GitHub's API limit kept the pull request from opening: Spotlight opens it at `until`. */
export interface HeldPullRequest {
  readonly heldUntil: Date;
}
