import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { effectiveEndingOf } from '@insights/domain/services/run-classification';
import type { RunEnd } from '@insights/domain/value-objects/run-end.vo';

const completedEndOf = (record: RunRecord): RunEnd | null =>
  record.end &&
  effectiveEndingOf(record.end, record.supersededAt) === 'completed'
    ? record.end
    : null;

const atSamePlace = (one: RunEnd, other: RunEnd): boolean =>
  one.location.taskId.equals(other.location.taskId) &&
  one.location.stationId.equals(other.location.stationId);

const endsAfter = (
  other: { record: RunRecord; end: RunEnd },
  one: { record: RunRecord; end: RunEnd },
): boolean => {
  const gap = other.end.endedAt.getTime() - one.end.endedAt.getTime();

  return (
    gap > 0 || (gap === 0 && other.record.runId.value > one.record.runId.value)
  );
};

// When the run's work came back to its station: the end of the first later run there. Work that came back because the pull request's base took work after its head was pushed (#1351) is no fault of the run, so it never follows it: a conflict of the head as pushed, from a stale cut of the base, still does.
export const followedAtOf = (
  record: RunRecord,
  records: readonly RunRecord[],
  baseMovedConflicts: readonly Date[] = [],
): Date | null => {
  const { end } = record;

  if (!end) {
    return null;
  }

  const later = records.flatMap((other) => {
    const otherEnd =
      other.runId.equals(record.runId) ||
      !other.workspaceId.equals(record.workspaceId)
        ? null
        : completedEndOf(other);

    return otherEnd &&
      atSamePlace(end, otherEnd) &&
      endsAfter({ record: other, end: otherEnd }, { record, end })
      ? [otherEnd]
      : [];
  });
  const next = later.reduce<RunEnd | null>(
    (first, each) =>
      first === null || each.endedAt.getTime() < first.endedAt.getTime()
        ? each
        : first,
    null,
  );

  if (!next) {
    return null;
  }

  const cameBackAt = next.queuedAt ?? next.startedAt ?? next.endedAt;
  const baseMoved = baseMovedConflicts.some(
    (at) =>
      at.getTime() > end.endedAt.getTime() &&
      at.getTime() <= cameBackAt.getTime(),
  );

  return baseMoved ? null : next.endedAt;
};
