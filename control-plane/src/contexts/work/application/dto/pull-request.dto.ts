export interface OpenedPullRequest {
  readonly url: string;
}

/** GitHub's API limit kept the pull request from opening: Spotlight opens it at `until`. */
export interface HeldPullRequest {
  readonly heldUntil: Date;
}

/** What GitHub shows of an opening whose outcome Spotlight did not learn. */
export type ReconciledOpening =
  | { readonly kind: 'opened'; readonly url: string }
  | { readonly kind: 'not-opened' }
  | { readonly kind: 'unknown' };
