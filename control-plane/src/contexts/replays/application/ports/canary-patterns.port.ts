export const CANARY_PATTERNS = Symbol('REPLAYS_CANARY_PATTERNS');

export interface CanaryPatternRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  // The names the search of the canary's pull request was asked for.
  readonly askNames: readonly string[];
  // against: the live arm's runs, which a variant run is compared with where the signal compares, as a search compares a candidate's replay with the live config's.
  readonly runs: readonly {
    readonly runId: string;
    readonly taskId: string;
    readonly against?: readonly string[];
  }[];
}

// Whether each run showed the pattern the search was asked for: by the pattern's per-run signal, or else by a correction of the run. Null for a run Spotlight could not tell.
export interface CanaryPatternReading {
  readonly from: 'signal' | 'corrections';
  readonly shown: ReadonlyMap<string, boolean | null>;
}

export interface CanaryPatternsPort {
  // Null when no pattern asked for the search.
  read(request: CanaryPatternRequest): Promise<CanaryPatternReading | null>;
}
