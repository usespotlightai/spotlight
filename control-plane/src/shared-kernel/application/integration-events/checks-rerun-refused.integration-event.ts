export const CHECKS_RERUN_REFUSED = 'github.checks-rerun-refused.v1';

export type ChecksRerunRefusedIntegrationEvent = {
  readonly kind: typeof CHECKS_RERUN_REFUSED;
  readonly workspaceId: string;
  readonly pullRequest: string;
  readonly repository: string;
  readonly branch: string | null;
  readonly checks: readonly string[];
};
