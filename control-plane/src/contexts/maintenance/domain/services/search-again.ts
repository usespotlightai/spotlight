import {
  ON_STATION_SUCCESS,
  type Pattern,
  type PatternSearchEnd,
  SEARCH_RESTARTED_AFTER_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import type { SearchAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';

// The fewest new tasks that search a pattern again, however few its last search saw.
const SEARCH_AGAIN_MIN_NEW_TASKS = 3;

// By its mode alone, since a canary's code names only its detector and the station's success has no code.
const modeOf = (code: string): string => {
  try {
    const parsed: unknown = JSON.parse(code);

    return typeof parsed === 'object' &&
      parsed !== null &&
      'mode' in parsed &&
      typeof parsed.mode === 'string'
      ? parsed.mode
      : code;
  } catch {
    return code;
  }
};

// The tasks of the pattern the search saw at its station, and the new ones since it ended at the station another search would run at.
const tasksAround = (
  pattern: Pattern,
  end: PatternSearchEnd,
): { readonly seen: number; readonly since: number } | null => {
  const { evidence } = pattern;

  if (evidence.source === 'usage') {
    return end.seenTasks === null
      ? null
      : { seen: end.seenTasks, since: evidence.finding.tasks - end.seenTasks };
  }

  const before = new Set<string>();
  const after = new Set<string>();

  for (const { at, stationId, taskId } of pattern.members) {
    if (at.getTime() <= end.at.getTime()) {
      if (stationId.equals(pattern.searchedStation)) {
        before.add(taskId.value);
      }
    } else if (stationId.equals(pattern.mainStation)) {
      after.add(taskId.value);
    }
  }

  return {
    seen: before.size,
    since: [...after].filter((each) => !before.has(each)).length,
  };
};

/**
 * Why a line that searches by itself searches a pattern again after its last
 * search ended with a verdict, or null. Searches now compare on the pattern's
 * own signal where that search compared on another; or the pattern showed on
 * at least as many new tasks as that search saw, and on 3 or more. The new
 * search's verdict is the next baseline, so each time it takes twice the tasks.
 * Never before a day passed, nor after a person's revert or hand back.
 */
export const searchAgainOf = (
  pattern: Pattern,
  now: Date,
): SearchAgain | null => {
  const end = pattern.searchEnd;

  if (
    !pattern.searchesAutomatically(now, true) ||
    end?.waitsFor !== 'team' ||
    end.comparedOn === null ||
    pattern.handBack !== null ||
    now.getTime() - end.at.getTime() < SEARCH_RESTARTED_AFTER_MS
  ) {
    return null;
  }

  const from = modeOf(end.comparedOn);
  const code = searchEvidenceOf(pattern)?.code;
  const to = code === undefined ? ON_STATION_SUCCESS : modeOf(code);

  if (to !== ON_STATION_SUCCESS && to !== from) {
    return { kind: 'signal', from, to };
  }

  const tasks = tasksAround(pattern, end);

  return tasks &&
    tasks.since >= Math.max(SEARCH_AGAIN_MIN_NEW_TASKS, tasks.seen)
    ? { kind: 'evidence', ...tasks }
    : null;
};
