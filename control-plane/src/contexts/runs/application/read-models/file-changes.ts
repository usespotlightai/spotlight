import type {
  ChangeHunk,
  FileChange,
  JournalStep,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import { hunksOf } from '@runs/domain/services/change-hunks';
import {
  hunksOfDiff,
  lastAttemptsDiff,
} from '@runs/domain/services/unified-diff';
import { workingCopyPath } from '@runs/domain/services/working-copy-path';

const MAX_TEXT_PER_FILE = 256_000;

const MAX_TEXT_PER_RUN = 1_000_000;

export const fileChangesOf = (journal: RunJournal): FileChange[] => {
  const files = new Map<string, { before: string; after: string }>();

  for (const step of journal.steps) {
    const change = step.change;

    if (change === null || change.path === null || change.path === '') {
      continue;
    }

    const seen = files.get(change.path);

    files.set(change.path, {
      before: seen ? seen.before : change.before,
      after: change.after,
    });
  }

  let left = MAX_TEXT_PER_RUN;

  return [...files.entries()]
    .filter(([, file]) => file.before !== file.after)
    .map(([path, file]) => {
      const size = file.before.length + file.after.length;

      if (size > MAX_TEXT_PER_FILE || size > left) {
        return { path, before: '', after: '', omitted: true };
      }

      left -= size;

      return { path, ...file, omitted: false };
    });
};

const netHunksOf = (
  steps: readonly JournalStep[],
  checkouts: readonly string[],
): ChangeHunk[] => {
  const order: string[] = [];
  const first = new Map<string, string>();
  const last = new Map<string, string>();

  for (const step of steps) {
    const change = step.change;

    if (change === null || change.path === null || change.path === '') {
      continue;
    }

    if (!first.has(change.path)) {
      first.set(change.path, change.before);
      order.push(change.path);
    }

    last.set(change.path, change.after);
  }

  return order.flatMap((path) =>
    hunksOf(
      workingCopyPath(path, checkouts) ?? path,
      first.get(path) ?? '',
      last.get(path) ?? '',
    ),
  );
};

/**
 * Whether the run left any checkout other than the commit it began on, by the last diff its runner journalled: null
 * where the runner did not tell for a checkout it left unchanged, as runners before it told did not.
 */
export const changedSinceStartIn = (
  attempts: readonly RunJournal[],
): boolean | null => {
  const ordered = [...attempts].sort(
    (one, other) => one.attempt - other.attempt,
  );
  const told = (
    lastAttemptsDiff(ordered, (each) => each.workingCopyDiff) ?? []
  ).map((each) => each.changedSinceStart);

  if (told.includes(true)) {
    return true;
  }

  return told.length > 0 && told.every((each) => each === false) ? false : null;
};

export const hunksOfRun = (
  attempts: readonly RunJournal[],
  checkouts: readonly string[],
): ChangeHunk[] => {
  const ordered = [...attempts].sort(
    (one, other) => one.attempt - other.attempt,
  );
  const diffed = lastAttemptsDiff(ordered, (each) => each.workingCopyDiff);

  return diffed
    ? diffed.flatMap((each) => hunksOfDiff(each.path, each.diff))
    : netHunksOf(
        ordered.flatMap((each) => each.steps),
        checkouts,
      );
};
