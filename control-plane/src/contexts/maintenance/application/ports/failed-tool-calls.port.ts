import type { UsageDigestsPort } from '@maintenance/application/ports/usage-digests.port';
import type { FailedToolCall } from '@maintenance/domain/value-objects/failed-tool-call';

export const FAILED_TOOL_CALLS = Symbol('MAINTENANCE_FAILED_TOOL_CALLS');

export type FailedToolCallsPort = UsageDigestsPort<FailedToolCall>;
