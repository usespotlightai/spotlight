import type { RunRequesterPublished } from '@shared-kernel/application/integration-events/run-ended.integration-event';

export const RUN_START_HOOKS_SKIPPED = 'runs.run-start-hooks-skipped.v1';

export type RunStartHooksSkippedIntegrationEvent = {
  readonly kind: typeof RUN_START_HOOKS_SKIPPED;
  readonly runId: string;
  readonly workspaceId: string;
  readonly requester: RunRequesterPublished;
  readonly attempt: number;
  readonly at: string;
  readonly skipped: readonly {
    readonly hook: string;
    readonly because: string;
  }[];
};
