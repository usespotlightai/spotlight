import type { RunRequesterPublished } from '@shared-kernel/application/integration-events/run-ended.integration-event';

export const RUN_USAGE_RECORDED = 'runs.run-usage-recorded.v2';

type CostPublished = {
  readonly amount: number;
  readonly currency: string;
};

type MeteredUsagePublished = {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cost: CostPublished | null;
};

type ServerCallsPublished = {
  readonly server: string;
  readonly calls: number;
  readonly failed: number;
  readonly latency: readonly number[];
  readonly lastCallFailed: boolean;
};

type UnknownUsageReasonPublished =
  | 'journal-unreadable'
  | 'usage-entry-unreadable'
  | 'recording-failed';

export type MeasuredUsagePublished = {
  readonly known: true;
  readonly ms: number | null;
  readonly steps: number;
  readonly errors: number;
  readonly changedLines: number;
  readonly contextTokens: number | null;
  readonly contextWindow: number | null;
  readonly contextOverflowed: boolean;
  readonly harnessCost: number | null;
  readonly harnessCurrency: string | null;
  readonly spentCosts: readonly CostPublished[];
  readonly unpricedCalls: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly servers: readonly ServerCallsPublished[];
  readonly skillsRead: readonly string[];
  readonly metered: MeteredUsagePublished;
};

type UnknownUsagePublished = {
  readonly known: false;
  readonly reason: UnknownUsageReasonPublished;
};

export type RunUsageRecordedIntegrationEvent = {
  readonly kind: typeof RUN_USAGE_RECORDED;
  readonly runId: string;
  readonly workspaceId: string;
  readonly requester: RunRequesterPublished;
  readonly listed: boolean;
  readonly attempt: number;
  readonly usage: MeasuredUsagePublished | UnknownUsagePublished;
};
