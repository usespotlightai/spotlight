import { distinct } from '@shared-kernel/domain/distinct';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export type ChatPlacementConflict = 'images' | 'working-copies';

const workingLines = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): readonly LineMap[] =>
  lines.filter((line) => repositories.some((each) => line.names(each)));

export const chatPlacementConflict = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): ChatPlacementConflict | null => {
  const working = workingLines(repositories, lines);
  const images = distinct(
    working.flatMap((line) => (line.image ? [line.image] : [])),
  );

  if (images.length > 1) {
    return 'images';
  }

  return WorkingCopyRequirement.agreed(
    working.map((line) => line.runsIn.workingCopies),
  )
    ? null
    : 'working-copies';
};

export const chatWorksOnNoLine = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): boolean => workingLines(repositories, lines).length === 0;

export const chatPlacement = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
  onNoLine: WorkingCopyRequirement,
): RunnerPlacement | null => {
  if (chatPlacementConflict(repositories, lines) !== null) {
    return null;
  }

  const placement = RunnerPlacement.every(
    workingLines(repositories, lines).map((line) => line.runsIn),
  );

  return placement.workingCopies.isAny
    ? placement.keeping(onNoLine)
    : placement;
};

export const chatSetupOf = (
  repository: Repository,
  lines: readonly LineMap[],
): string | null => {
  const setups = [
    ...new Set(
      lines.flatMap((line) => {
        const setup = line.repositories.setupOf(repository);
        return nonEmpty(setup) ? [setup] : [];
      }),
    ),
  ];

  return setups.length === 1 ? (setups[0] ?? null) : null;
};
