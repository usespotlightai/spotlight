export const SEARCH_LESSONS = Symbol('REPLAYS_SEARCH_LESSONS');

// A lesson as a search's proposers may read it, drawn only from evidence they may see.
export interface SearchLesson {
  readonly cue: string;
  readonly lesson: string;
  readonly verdict: string;
  readonly confidence: string;
  readonly notes: readonly string[];
}

// The station and the candidates asked for by name: a context that asks for a candidate knows what it is about.
export interface SearchLessonsFor {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly asks: readonly string[];
}

export interface SearchLessonsPort {
  // Up to five; none when the lessons cannot be read, so a search is never held up by them.
  forSearch(search: SearchLessonsFor): Promise<readonly SearchLesson[]>;
}
