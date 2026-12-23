import type {
  CorrectedAt,
  PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  type OutsideCause,
  outsideCauseOf,
} from '@maintenance/domain/services/outside-cause';
import { stampedByGitHub } from '@maintenance/domain/value-objects/correction-source';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

// What commit order said of a send-back: its cause, or none, once read; unknown when GitHub's activity does not reach the run's pushes; unpermitted when GitHub refuses Spotlight a repository of it.
export type CauseRead = (
  | { readonly kind: 'read'; readonly cause: OutsideCause | null }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'unpermitted' }
) & { readonly repositories: RepositoriesAnswered };

// The repositories GitHub let Spotlight read, also where its activity did not reach the pushes, and those it refused.
export interface RepositoriesAnswered {
  readonly read: readonly Repository[];
  readonly refused: readonly Repository[];
}

export const NONE_ANSWERED: RepositoriesAnswered = { read: [], refused: [] };

// Whether a send-back of the run's work comes of its base moving after the run pushed it, by commit order, whatever either clock says. Read on the task's pull requests, or on its branch before it has one. A failure GitHub may recover from is thrown, to be read again.
export class BaseMovedCauses {
  constructor(
    private readonly work: Pick<WorkPort, 'producingRuns' | 'branchOf'>,
    private readonly pushes: PushesOnBasePort,
  ) {}

  async of(
    task: CorrectedTask,
    correction: Pick<Correction, 'runId' | 'at' | 'source'>,
  ): Promise<CauseRead> {
    // An agent's review sends work back before it opens the pull request: the task's branch is read then (R11-P3-58).
    const branch =
      task.pullRequests.length === 0 ? await this.work.branchOf(task.id) : null;

    if (
      task.pullRequests.length === 0 &&
      (branch === null || branch.repositories.length === 0)
    ) {
      return { kind: 'read', cause: null, repositories: NONE_ANSWERED };
    }

    const run = (await this.work.producingRuns(task.id)).find((each) =>
      each.runId.equals(correction.runId),
    );
    // Only heads the run moved: one it left as it found it was pushed before it started.
    const heads =
      run?.heads
        .filter((each) => each.ended !== each.started)
        .map((each) => each.ended) ?? [];

    const correctedAt: CorrectedAt = stampedByGitHub(correction.source)
      ? { onGitHub: correction.at }
      : {
          afterRunStartMs: run
            ? correction.at.getTime() - run.orderedAt.getTime()
            : null,
        };
    const answers = branch
      ? await this.pushes.onBranch(task.workspaceId, branch, heads, correctedAt)
      : await this.pushes.of(
          task.workspaceId,
          task.pullRequests.map((each) => each.url),
          heads,
          correctedAt,
        );
    const repositories = {
      read: answers.flatMap((each) =>
        each.kind === 'read' || each.kind === 'unknown'
          ? [each.repository]
          : [],
      ),
      refused: answers.flatMap((each) =>
        each.kind === 'refused' ? [each.repository] : [],
      ),
    };

    if (repositories.refused.length > 0) {
      return { kind: 'unpermitted', repositories };
    }

    // A pull request or commit GitHub no longer has leaves the send-back the run's.
    if (answers.some((each) => each.kind === 'gone')) {
      return { kind: 'read', cause: null, repositories };
    }

    if (answers.some((each) => each.kind === 'unknown')) {
      return { kind: 'unknown', repositories };
    }

    return {
      kind: 'read',
      cause: outsideCauseOf(
        heads,
        answers.flatMap((each) => (each.kind === 'read' ? each.pushes : [])),
      ),
      repositories,
    };
  }
}
