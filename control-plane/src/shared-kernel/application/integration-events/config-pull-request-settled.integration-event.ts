export const CONFIG_PULL_REQUEST_SETTLED =
  'replays.config-pull-request-settled.v1';

// A config pull request a station search proposed merged, closed, failed to open, started or stopped waiting for its file in the repository, or was undone after it merged. A context that asked for the search reads where its ask is through the published port.
export type ConfigPullRequestSettledIntegrationEvent = {
  readonly kind: typeof CONFIG_PULL_REQUEST_SETTLED;
  readonly pullRequestId: string;
  readonly workspaceId: string;
};
