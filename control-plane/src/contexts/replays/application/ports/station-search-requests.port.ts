export const STATION_SEARCH_REQUESTS = Symbol('STATION_SEARCH_REQUESTS');

export interface StationSearchRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  // Null when Spotlight asks by itself, for a pattern it found.
  readonly requester: string | null;
  readonly name: string;
  readonly hypothesis: string;
  // The pattern the search is asked to fix, when a replay can see it in one run; the search then compares on it.
  readonly pattern?: SearchedPattern | null;
}

export interface SearchedPattern {
  // The per-run signal as maintenance registered it; replays keep it and hand it back to score runs.
  readonly code: string;
  readonly shows: string;
  readonly gate: 'yes' | 'conditional' | 'no';
  readonly tasks: readonly string[];
  readonly runs: readonly { readonly runId: string; readonly taskId: string }[];
  // replay: a seed replay of its tasks decides whether replay can prove a fix; canary: none can, so the search proposes one change for a canary.
  readonly proof?: 'replay' | 'canary';
  // The skills and tools it proved no run used, which its fix may remove.
  readonly unused?: readonly {
    readonly part: 'skill' | 'tool';
    readonly name: string;
  }[];
  // How often it came lately: the tasks it was found on, over how many days.
  readonly recent?: { readonly tasks: number; readonly days: number } | null;
  // Its signal is a failing tool call, so a fix shows as fewer tool errors.
  readonly countsToolErrors?: boolean;
  // Its signal is a run's cost, so a fix is a cheaper config.
  readonly lowersCost?: boolean;
  // A claim the judge marks on every replayed run, which then shows the pattern where its mark fails it; the code then scores live runs only.
  readonly claim?: string | null;
}

// A refusal says when the station may take the request again by itself; maintenance asks again then, or sooner once the refusal is lifted.
export type StationSearchRequestOutcome =
  | { readonly outcome: 'started' | 'joined' }
  | {
      readonly outcome: 'refused';
      readonly reason: string;
      readonly retryAt: Date;
    };

// A candidate asked for by name at a station, as in a station search request.
export interface StationSearchAsk {
  readonly workspaceId: string;
  readonly stationId: string;
  readonly name: string;
}

// How a merged config pull request was undone: by a revert pull request, or by an apply that brought back the config it was based on, when by is null.
interface StationSearchRevert {
  readonly at: Date;
  readonly by: string | null;
  readonly reason: string | null;
}

// What the newest canary of the pull request said of the pattern: the change helped it, hurt the station, or ended before the pattern clearly went down, and how sure that is.
// From unused-removal: no canary could decide, and the merged change only removed skills no run used, which gate (b) and the hiding checks vouched for.
interface StationSearchCanary {
  readonly verdict: 'helped' | 'hurt' | 'inconclusive';
  readonly confidence: 'high' | 'medium';
  readonly at: Date;
  readonly from: 'canary' | 'unused-removal';
}

// The config pull request of a search's pick: still open (or not opened yet), kept while the file in the repository stops its edit, merged into the config's file in its repository, or closed without a merge, and why.
export type StationSearchPullRequest = (
  | { readonly state: 'open'; readonly url: string | null }
  | {
      readonly state: 'blocked';
      readonly url: null;
      readonly reason: string;
      readonly since: Date;
    }
  | {
      readonly state: 'merged';
      readonly url: string;
      readonly repository: string;
      readonly path: string;
      readonly mergedAt: Date;
      // The config fingerprints the change was based on and proposed, and when Spotlight saw the station run it.
      readonly basedOn: string | null;
      readonly proposing: string | null;
      readonly appliedAt: Date | null;
      readonly revert: StationSearchRevert | null;
    }
  | {
      readonly state: 'closed';
      readonly url: string | null;
      readonly reason: string;
    }
) & { readonly canary: StationSearchCanary | null };

// Where the newest search that took the asked candidate is: still searching or picking, proposed a config change and where its pull request is, or ended without one, and why. Gone when no search holds the candidate.
export type StationSearchProgress =
  | { readonly state: 'searching' | 'gone' }
  // It found candidates and waits, holding nothing, for new tasks the pattern shows on to prove them on.
  | { readonly state: 'waiting'; readonly reason: string }
  | {
      readonly state: 'proposed';
      readonly pullRequest: StationSearchPullRequest;
    }
  // An ended search sends the pattern back to the team, or, when replay cannot prove a fix for it, on to a canary on live tasks.
  | {
      readonly state: 'ended';
      readonly reason: string;
      // Retry: the search stopped without a verdict, such as a person's stop, so the pattern may be searched again later.
      readonly waitsFor: 'team' | 'canary' | 'retry';
      // The signal code of the pattern the search compared on, or null for the station's success.
      readonly comparedOn: string | null;
      readonly handOver: StationSearchHandOver | null;
    };

// The best candidate a search left to a person: what it changes, and why, for the team to open as a config pull request.
export interface StationSearchHandOver {
  readonly searchId: string;
  readonly candidate: string;
  readonly evidence: string;
  readonly changes: readonly {
    readonly part: string;
    readonly name: string | null;
    readonly kind: 'added' | 'removed' | 'changed';
    readonly was: string | null;
    readonly now: string | null;
  }[];
}

// Candidates asked for by name at a station whose asker no longer waits for them.
export interface StationSearchWithdrawal {
  readonly workspaceId: string;
  readonly stationId: string;
  readonly names: readonly string[];
}

export interface StationLiveAsk {
  readonly lineId: string;
  readonly stationId: string;
}

// A station's live config, with and without its judge, and the newest merged config pull request that proposed it, when one did: on Spotlight's clock when it saw the station take it, null until it did; asks: the candidate names asked of its search. searchedFor: the candidate names asked of every search whose merged config pull request at the station stands.
export interface StationLiveConfig {
  readonly fingerprint: string;
  readonly agentFingerprint: string;
  readonly pullRequest: {
    readonly url: string;
    readonly searchId: string | null;
    readonly appliedAt: Date | null;
    readonly asks: readonly string[];
  } | null;
  readonly searchedFor: readonly string[];
}

export interface StationSearchRequestsPort {
  request(request: StationSearchRequest): Promise<StationSearchRequestOutcome>;
  liveConfig(at: StationLiveAsk): Promise<StationLiveConfig | null>;
  progress(ask: StationSearchAsk): Promise<StationSearchProgress>;
  // Stops the active search at the station when it searches only for these candidates.
  withdraw(withdrawal: StationSearchWithdrawal): Promise<void>;
}
