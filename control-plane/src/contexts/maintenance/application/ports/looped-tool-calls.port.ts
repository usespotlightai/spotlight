import type { UsageDigestsPort } from '@maintenance/application/ports/usage-digests.port';
import type { LoopedToolCall } from '@maintenance/domain/value-objects/looped-tool-call';

export const LOOPED_TOOL_CALLS = Symbol('MAINTENANCE_LOOPED_TOOL_CALLS');

export type LoopedToolCallsPort = UsageDigestsPort<LoopedToolCall>;
