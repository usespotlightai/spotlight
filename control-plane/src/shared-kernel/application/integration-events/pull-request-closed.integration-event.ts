export const PULL_REQUEST_CLOSED = 'github.pull-request-closed.v1';

export type PullRequestClosedIntegrationEvent = {
  readonly kind: typeof PULL_REQUEST_CLOSED;
  readonly workspaceId: string;
  readonly pullRequest: string;
  readonly repository: string;
  readonly gitHubId: number | null;
  readonly closedAt: string | null;
  // The order of its closes, merges and reopens, as the GitHub context decided it: each is later than the one before, however late it arrives. Left out by older versions.
  readonly stateAt?: string;
  // True when GitHub never sent the webhook of the close, and Spotlight found it by asking GitHub. Left out when the webhook came.
  readonly reconciled?: boolean;
} & (
  | { readonly merged: true; readonly mergeCommit: string }
  | { readonly merged: false; readonly mergeCommit: null }
);
