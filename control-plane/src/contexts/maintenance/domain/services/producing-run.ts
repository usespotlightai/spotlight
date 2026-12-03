import type { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import type { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export interface ProducingRunCandidate {
  readonly orderedAt: Date;
  readonly heads: readonly {
    readonly folder: string;
    readonly started: string | null;
    readonly ended: string;
  }[];
  // The files the run changed, by their path in the working copy: the checkout folder, then the path in it.
  readonly changed: readonly string[];
}

// What a correction is about: a repository, a file in it when it names one, the agent commit it was on when known, and when it was said.
export interface CorrectedWork {
  readonly repository: Repository;
  readonly path: string | null;
  readonly head: string | null;
  readonly at: Date;
}

// The work a correction with a place in a repository is about; null for one said on the task.
export const correctedWorkOf = (said: {
  readonly place: CorrectionPlace | null;
  readonly pair: CorrectionPair | null;
  readonly reviewedHead: string | null;
  readonly at: Date;
}): CorrectedWork | null =>
  said.place
    ? {
        repository: said.place.repository,
        path: said.place.path,
        head: said.reviewedHead ?? said.pair?.before ?? null,
        at: said.at,
      }
    : null;

const sameFolder = (folder: string, repository: Repository): boolean =>
  folder.toLowerCase() === repository.name.toLowerCase();

const headIn = (
  run: ProducingRunCandidate,
  repository: Repository,
): ProducingRunCandidate['heads'][number] | null =>
  run.heads.find((each) => sameFolder(each.folder, repository)) ?? null;

// The runs that moved the repository's commit: from the commit each recorded it started from, or else from where the run before it ended.
const committingIn = <Run extends ProducingRunCandidate>(
  runs: readonly Run[],
  repository: Repository,
): Run[] => {
  let last: string | null = null;

  return runs.filter((run) => {
    const head = headIn(run, repository);
    const started = head?.started ?? last;

    last = head?.ended ?? last;
    return head !== null && started !== null && head.ended !== started;
  });
};

const changedFile = (
  run: ProducingRunCandidate,
  repository: Repository,
  path: string,
): boolean =>
  run.changed.some((each) => {
    const [folder, ...rest] = each.split('/');

    return sameFolder(folder, repository) && rest.join('/') === path;
  });

// The run whose commits a correction is about: the last run that changed its file, or else the last run that committed to its repository, up to the agent commit it was on.
// Null when no run committed there, so the correction stays with the run it was said during.
export const producingRunOf = <Run extends ProducingRunCandidate>(
  runs: readonly Run[],
  about: CorrectedWork,
): Run | null => {
  const before = runs.filter(
    (each) => each.orderedAt.getTime() < about.at.getTime(),
  );
  const head = about.head;
  const reached =
    head === null
      ? -1
      : before
          .map((each) => headIn(each, about.repository)?.ended)
          .lastIndexOf(head);
  const committing = committingIn(
    reached >= 0 ? before.slice(0, reached + 1) : before,
    about.repository,
  ).reverse();
  const path = about.path;
  const changedIt =
    path === null
      ? undefined
      : committing.find((each) => changedFile(each, about.repository, path));

  return changedIt ?? firstOf(committing) ?? null;
};
