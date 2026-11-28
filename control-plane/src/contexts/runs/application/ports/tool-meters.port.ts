import type { ModelCost } from '@shared-kernel/domain/value-objects/model-usage.vo';

export const TOOL_METERS = Symbol('TOOL_METERS');

export interface MeteredToolCall {
  readonly attempt: number;
  readonly tool: string;
  readonly integration: string;
  readonly hook: string | null;
  readonly model: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cost: ModelCost | null;
}

export type MeterOutcome = 'journalled' | 'after-usage' | 'no-run';

export interface ToolMetersPort {
  record(runId: string, call: MeteredToolCall, at: Date): Promise<MeterOutcome>;
}
