import type { SearchOutcome } from '@maintenance/domain/value-objects/search-outcome';

export const SEARCH_OUTCOMES = Symbol('MAINTENANCE_SEARCH_OUTCOMES');

// What a station search came to, read when it settles or when the config pull request of its pick does. Null for a search no pattern asked for, or one still running.
export interface SearchOutcomesPort {
  ofSearch(searchId: string): Promise<SearchOutcome | null>;
  ofPullRequest(pullRequestId: string): Promise<SearchOutcome | null>;
}
