import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternFilingKind } from '@maintenance/domain/value-objects/pattern-route';

// What a line routes by itself: tasks need it to file and a maintenance station that takes them, searches need it to search.
export interface LineRouting {
  readonly files: boolean;
  readonly searches: boolean;
  readonly takesTasks: boolean;
}

const NO_SEARCHES =
  'The line does not search its stations by itself, so it waits for you to start one.';

const NO_MAINTENANCE_STATION =
  'The line has no maintenance station that takes tasks, so it waits for one.';

const NO_FILING =
  'The line does not file tasks by itself, so it waits for you to file one.';

const SEARCH_FAILED =
  "Spotlight couldn't start the search; it tries again later.";

const NO_MEMORY_PROPOSAL =
  'Spotlight proposes no memory change by itself, so it waits for you.';

// Why a surfaced, unrouted pattern waits for the team, in one sentence; null when Spotlight routes it or another reason says why.
export const waitingReasonOf = (
  pattern: Pattern,
  filesTo: PatternFilingKind,
  line: LineRouting,
  now: Date,
): string | null => {
  if (
    pattern.state !== 'surfaced' ||
    pattern.route !== null ||
    pattern.link !== null ||
    pattern.filingBlock(now) !== null
  ) {
    return null;
  }

  if (pattern.searchRefusal !== null) {
    return pattern.searchRefusal.reason;
  }

  if (
    pattern.searchEnd !== null ||
    pattern.fixRevert !== null ||
    pattern.handBack !== null
  ) {
    return null;
  }

  switch (filesTo) {
    case 'search':
      if (!line.searches || !pattern.searchesAutomatically(now)) {
        return NO_SEARCHES;
      }

      return pattern.searchFailedAt === null ? null : SEARCH_FAILED;
    case 'task':
      if (!line.takesTasks) {
        return NO_MAINTENANCE_STATION;
      }

      return line.files && pattern.filesAutomatically ? null : NO_FILING;
    case 'memory':
    case 'memory-change':
      return NO_MEMORY_PROPOSAL;
    case 'team':
      return null;
  }
};
