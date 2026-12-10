import type { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import type { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { WithoutRunReason } from '@maintenance/domain/value-objects/correction-without-run';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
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
  // When the run opened the pull request or rewrote its title and description, and in which repository when it named one.
  readonly pullRequestWrites: readonly {
    readonly repository: string | null;
    readonly at: Date;
  }[];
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

// Where in the runs' own order the last run that ended at the agent commit a correction was on stands; -1 when it names no commit or no run ended there.
const reachedIn = (
  runs: readonly ProducingRunCandidate[],
  about: CorrectedWork,
): number =>
  about.head === null
    ? -1
    : runs
        .map((each) => headIn(each, about.repository)?.ended)
        .lastIndexOf(about.head);

// The runs up to the one that ended at the agent commit a correction was on, whatever the clocks say; without such a commit, the runs ordered before it was said.
const runsUpTo = <Run extends ProducingRunCandidate>(
  runs: readonly Run[],
  about: CorrectedWork,
): readonly Run[] => {
  const reached = reachedIn(runs, about);

  return reached >= 0
    ? runs.slice(0, reached + 1)
    : runs.filter((each) => each.orderedAt.getTime() < about.at.getTime());
};

// The run whose commits a correction is about: the last run that changed its file, or else the last run that committed to its repository, up to the agent commit it was on.
// Null when no run committed there, so the correction stays with the run it was said during.
export const producingRunOf = <Run extends ProducingRunCandidate>(
  runs: readonly Run[],
  about: CorrectedWork,
): Run | null => {
  const committing = committingIn(
    runsUpTo(runs, about),
    about.repository,
  ).reverse();
  const path = about.path;
  const changedIt =
    path === null
      ? undefined
      : committing.find((each) => changedFile(each, about.repository, path));

  return changedIt ?? firstOf(committing) ?? null;
};

// Why a correction about work in a repository found no run: no run ended at the agent commit it was on, or none came before it. Null for one said on the task, which waits for a run.
export const withoutRunReasonOf = (
  runs: readonly ProducingRunCandidate[],
  about: CorrectedWork | null,
): WithoutRunReason | null => {
  if (about === null) {
    return null;
  }

  return about.head === null || reachedIn(runs, about) >= 0
    ? 'no-run-before'
    : 'unknown-commit';
};

// A write that names no repository went to the line's default one, the only repository of most tasks. One that names the owner must name this repository; a bare name, one of this name.
const writesTo = (
  write: ProducingRunCandidate['pullRequestWrites'][number],
  repository: Repository,
): boolean => {
  const named = write.repository?.toLowerCase() ?? null;

  if (named === null) {
    return true;
  }

  return named.includes('/')
    ? named === repository.value.toLowerCase()
    : named === repository.name.toLowerCase();
};

// The run that last opened the pull request or rewrote its title and description before the correction; null when no run did.
export const pullRequestWriterOf = <Run extends ProducingRunCandidate>(
  runs: readonly Run[],
  about: { readonly repository: Repository; readonly at: Date },
): Run | null => {
  let found: { run: Run; at: number } | null = null;

  for (const run of runs) {
    for (const write of run.pullRequestWrites) {
      const at = write.at.getTime();

      if (
        at < about.at.getTime() &&
        writesTo(write, about.repository) &&
        (found === null || at >= found.at)
      ) {
        found = { run, at };
      }
    }
  }

  return found?.run ?? null;
};

// Whether a correction counts against the run that wrote the pull request's text: a review of the whole pull request, one that names no file, in a pattern about that text.
export const countsAgainstPullRequestText = (
  concerns: PatternConcern,
  said: {
    readonly source: CorrectionSource;
    readonly place: CorrectionPlace | null;
  },
): boolean =>
  concerns === 'pull-request' &&
  said.source === 'review-comment' &&
  said.place !== null &&
  said.place.path === null;

// The run a correction counts against in a pattern: the run that wrote the pull request's text when it counts against that, else the run that wrote the change.
export const runOfConcern = <Run>(
  concerns: PatternConcern,
  said: {
    readonly source: CorrectionSource;
    readonly place: CorrectionPlace | null;
  },
  runs: { readonly change: Run; readonly pullRequest: Run | null },
): Run =>
  runs.pullRequest !== null && countsAgainstPullRequestText(concerns, said)
    ? runs.pullRequest
    : runs.change;

// The run that wrote the pull request's text before a correction with a place in a repository.
export const pullRequestWriterOfCorrection = <
  Run extends ProducingRunCandidate,
>(
  runs: readonly Run[],
  said: { readonly place: CorrectionPlace | null; readonly at: Date },
): Run | null =>
  said.place
    ? pullRequestWriterOf(runs, {
        repository: said.place.repository,
        at: said.at,
      })
    : null;

// The run a correction itself counts against: the run that wrote the pull request's text when every pattern it is in counts it there, else the run that wrote the change.
export const countedRunOf = <Run>(
  concerns: readonly PatternConcern[],
  said: {
    readonly source: CorrectionSource;
    readonly place: CorrectionPlace | null;
  },
  runs: { readonly change: Run; readonly pullRequest: Run | null },
): Run =>
  runs.pullRequest !== null &&
  concerns.length > 0 &&
  concerns.every((each) => countsAgainstPullRequestText(each, said))
    ? runs.pullRequest
    : runs.change;
