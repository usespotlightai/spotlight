export const WORKSPACE_RUNNERS_CHANGED = 'runners.workspace-runners-changed.v1';

export type WorkspaceRunnersChangedIntegrationEvent = {
  readonly kind: typeof WORKSPACE_RUNNERS_CHANGED;
  readonly workspaceId: string;
};
