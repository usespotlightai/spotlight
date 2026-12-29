/** What tells whether GitHub sent it. Nobody has read its body yet. */
export interface UnverifiedGitHubDelivery {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly raw: Uint8Array | null;
}

export interface GitHubDelivery extends UnverifiedGitHubDelivery {
  readonly body: unknown;
}
