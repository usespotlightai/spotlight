import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type SearchEvidence,
  searchEvidenceOf,
} from '@maintenance/domain/services/search-evidence';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A maintenance task is still fixing the pattern while it is filed or being fixed.
const FIXING: readonly Pattern['state'][] = ['filed', 'fixing'];

// The maintenance task still fixing the pattern at this station, or null.
export const fixingTaskAt = (
  pattern: Pattern,
  station: StationId,
): TaskId | null => {
  const { route } = pattern;

  return FIXING.includes(pattern.state) &&
    route?.kind === 'task' &&
    pattern.searchedStation.equals(station)
    ? route.taskId
    : null;
};

// What a replay check of a fix for the pattern compares on: its search evidence, or null when no replay can show it and only a canary could. `corrected` are the runs its corrections fault.
export const fixReplayAimOf = (
  pattern: Pattern,
  now: Date,
  corrected: readonly { readonly runId: RunId; readonly taskId: TaskId }[],
): SearchEvidence | null => {
  const evidence = searchEvidenceOf(pattern, now, corrected);

  return evidence && evidence.proof !== 'canary' ? evidence : null;
};
