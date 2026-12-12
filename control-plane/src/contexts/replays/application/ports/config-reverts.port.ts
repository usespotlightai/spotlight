export const CONFIG_REVERTS = Symbol('CONFIG_REVERTS');

// A merged config pull request of a search that made the station worse, by its link.
export interface ConfigRevertRequest {
  readonly workspaceId: string;
  readonly pullRequest: string;
}

// Proposed: Spotlight proposes the revert, or did already; refused: it cannot, and why.
export type ConfigRevertOutcome =
  | { readonly outcome: 'proposed'; readonly pullRequestId: string }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface ConfigRevertsPort {
  propose(request: ConfigRevertRequest): Promise<ConfigRevertOutcome>;
}
