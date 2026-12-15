export const PATTERN_SIGNALS = Symbol('REPLAYS_PATTERN_SIGNALS');

// Shown when the run shows the pattern, clear when it does not, unread when it left nothing to tell.
export type RunSignal = 'shown' | 'clear' | 'unread';

export interface SignalRunsRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  // The signal as maintenance registered it for the search; replays keep it and never read it.
  readonly code: string;
  // against: the runs of the live config's replay of the same task, which a candidate's replayed run is compared with where the signal compares.
  readonly runs: readonly {
    readonly runId: string;
    readonly taskId: string;
    readonly against?: readonly string[];
  }[];
}

/**
 * Scores runs on a pattern's per-run signal (maintenance owns the failure-mode
 * catalogue and provides this port). Any run counts, live or replayed.
 * - `code` is the signal as registered for the pattern (`SearchedPattern.code`
 *   on a search ask); pass it back unchanged.
 * - The answer has one entry per asked run: `shown`, `clear`, or `unread`
 *   when the run left nothing to tell or the code could not be read.
 * - It reads journals, so call it outside a transaction that holds a lock.
 */
export interface PatternSignalsPort {
  scored(request: SignalRunsRequest): Promise<ReadonlyMap<string, RunSignal>>;
}
