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

const conflictAmong = (
  working: readonly LineMap[],
): ChatPlacementConflict | null => {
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

// The lines that place a chat: all that work in its repositories. If their images or stores differ, only the oldest one
// that works in every repository. If there is none, all of them, and they conflict.
export const linesPlacingChat = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): readonly LineMap[] => {
  const working = workingLines(repositories, lines);

  if (conflictAmong(working) === null) {
    return working;
  }

  const oldest = working.find((line) =>
    repositories.every((each) => line.names(each)),
  );

  return oldest ? [oldest] : working;
};

export const chatPlacementConflict = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): ChatPlacementConflict | null =>
  conflictAmong(linesPlacingChat(repositories, lines));

// As many of the repositories as one place can hold, in their order. The first always stays.
export const repositoriesPlacedTogether = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): readonly Repository[] =>
  repositories.reduce<readonly Repository[]>(
    (placed, each) =>
      chatPlacementConflict([...placed, each], lines) === null
        ? [...placed, each]
        : placed,
    [],
  );

export const chatWorksOnNoLine = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
): boolean => workingLines(repositories, lines).length === 0;

export const chatPlacement = (
  repositories: readonly Repository[],
  lines: readonly LineMap[],
  onNoLine: WorkingCopyRequirement,
): RunnerPlacement | null => {
  const placing = linesPlacingChat(repositories, lines);

  if (conflictAmong(placing) !== null) {
    return null;
  }

  const placement = RunnerPlacement.every(placing.map((line) => line.runsIn));

  return placement.workingCopies.isAny
    ? placement.keeping(onNoLine)
    : placement;
};

export const chatSetupOf = (
  repository: Repository,
  placing: readonly LineMap[],
): string | null => {
  const setups = [
    ...new Set(
      placing.flatMap((line) => {
        const setup = line.repositories.setupOf(repository);
        return nonEmpty(setup) ? [setup] : [];
      }),
    ),
  ];

  return setups.length === 1 ? (setups[0] ?? null) : null;
};
