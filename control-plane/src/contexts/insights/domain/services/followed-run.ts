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

// When the run's work came back to its station: the end of the first later run there, unless the send-back that brought it back had an outside cause (R11-P3-34), or Spotlight's own conflict reaction sent it back with no run's send-back after the conflict (#1351).
export const followedAtOf = (
  record: RunRecord,
  records: readonly RunRecord[],
  baseMovedConflicts: readonly Date[] = [],
  sentBackOutside = false,
): Date | null => {
  const { end } = record;

  if (!end || sentBackOutside) {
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
  const between = (at: Date, from: Date): boolean =>
    at.getTime() > from.getTime() && at.getTime() <= cameBackAt.getTime();
  // A run elsewhere that sent the work back after the conflict judged it: its correction's cause decides, as above.
  const sentBackAfter = (conflict: Date): boolean =>
    records.some(
      (other) =>
        other.workspaceId.equals(record.workspaceId) &&
        other.passed !== null &&
        other.passed.to.equals(end.location.stationId) &&
        between(other.passed.at, conflict),
    );
  const baseMoved = baseMovedConflicts.some(
    (at) => between(at, end.endedAt) && !sentBackAfter(at),
  );

  return baseMoved ? null : next.endedAt;
};
