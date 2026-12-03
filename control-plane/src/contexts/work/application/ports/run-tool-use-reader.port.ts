export const RUN_TOOL_USE_READER = Symbol('RUN_TOOL_USE_READER');

export interface RunToolUseRow {
  readonly runId: string;
  readonly orderedAt: Date;
  readonly tools: readonly string[];
  readonly used: readonly string[];
}

export interface RunToolUseReaderPort {
  of(runIds: readonly string[]): Promise<readonly RunToolUseRow[]>;
}
