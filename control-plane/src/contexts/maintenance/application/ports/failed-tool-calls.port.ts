import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { ToolCallsRead } from '@maintenance/domain/value-objects/failed-tool-call';

export const FAILED_TOOL_CALLS = Symbol('MAINTENANCE_FAILED_TOOL_CALLS');

export interface FailedToolCallsRead {
  readonly after: Date;
  readonly until: Date;
  readonly runs: number;
  readonly shape: number;
}

export interface FailedToolCallsPort {
  failedBetween(
    place: UsageRunsPlace,
    read: FailedToolCallsRead,
  ): Promise<ToolCallsRead>;
}
