// What a change to the platform pool of a workspace did. Unset: the workspace has no platform pool, and the deployment sets no platform provisioner to add one. Key taken: the workspace has its own pool with the key of the platform pool.
// Enabled or disabled: the pool after the change, with the work that the operator allows it for the workspace and its run limit, or null with no limit.
export type PlatformPoolChangeDto =
  | {
      readonly outcome: 'disabled' | 'enabled';
      readonly allowsSecrets: boolean;
      readonly allowsReviewWork: boolean;
      readonly maxRuns: number | null;
    }
  | { readonly outcome: 'unset' }
  | { readonly outcome: 'key-taken' };
