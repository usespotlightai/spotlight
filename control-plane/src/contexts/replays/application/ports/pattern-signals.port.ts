export const PATTERN_SIGNALS = Symbol('REPLAYS_PATTERN_SIGNALS');

// Shown when the run shows the pattern, clear when it does not, unread when it left nothing to tell.
export type RunSignal = 'shown' | 'clear' | 'unread';

export interface SignalRunsRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  // The signal as maintenance registered it for the search; replays keep it and never read it.
  readonly code: string;
  readonly runs: readonly { readonly runId: string; readonly taskId: string }[];
}

export interface PatternSignalsPort {
  scored(request: SignalRunsRequest): Promise<ReadonlyMap<string, RunSignal>>;
}
