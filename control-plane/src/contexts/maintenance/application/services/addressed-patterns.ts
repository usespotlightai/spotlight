import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type AddressedCorrections,
  addressedCorrectionsOf,
  fixingMergeOf,
  type MergedPullRequest,
  mayBeAddressed,
} from '@maintenance/domain/services/addressed-corrections';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const addressedAfter = async (
  work: WorkPort,
  pattern: Pattern,
  merged: readonly MergedPullRequest[],
): Promise<AddressedCorrections | null> => {
  const fix = fixingMergeOf(pattern, merged);

  if (!fix) {
    return null;
  }

  const stationIds = [
    ...new Set(pattern.members.map((each) => each.stationId.value)),
  ].map((each) => StationId.of(each));

  return addressedCorrectionsOf(
    pattern,
    [fix],
    await work.tasksMergedAt(stationIds, fix.mergedAt),
  );
};

export const addressedOfEach = async (
  work: WorkPort,
  patterns: readonly Pattern[],
): Promise<ReadonlyMap<string, AddressedCorrections | null>> => {
  const open = patterns.filter(mayBeAddressed);

  if (open.length === 0) {
    return new Map();
  }

  const taskIds = [
    ...new Set(
      open.flatMap((each) => each.members.map((member) => member.taskId.value)),
    ),
  ].map((each) => TaskId.of(each));
  const merged = await work.mergedPullRequests(taskIds);

  return new Map(
    await Promise.all(
      open.map(
        async (each) =>
          [each.id.value, await addressedAfter(work, each, merged)] as const,
      ),
    ),
  );
};

export const addressedOf = async (
  work: WorkPort,
  pattern: Pattern,
): Promise<AddressedCorrections | null> =>
  (await addressedOfEach(work, [pattern])).get(pattern.id.value) ?? null;
