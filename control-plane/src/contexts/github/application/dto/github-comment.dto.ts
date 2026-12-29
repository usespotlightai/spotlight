/** What somebody wrote on a pull request or an issue: a comment, a review, or the text of a new issue. */
export interface GitHubComment {
  readonly on: 'pull-request' | 'issue';
  // The page of the pull request or issue.
  readonly url: string;
  readonly repository: string;
  readonly title: string;
  readonly description: string | null;
  readonly body: string;
  // The lines it is about, in a review.
  readonly path: string | null;
  readonly from: number | null;
  readonly to: number | null;
  // The number GitHub gives the account.
  readonly accountId: string | null;
  readonly byBot: boolean;
}
