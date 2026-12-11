import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HANDOVER_TO_FINISH } from '@shared-kernel/domain/value-objects/handover-word';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UntrialableRunError } from '@work/domain/exceptions/untrialable-run.error';
import { HandoverFor } from '@work/domain/services/handover-for';
import {
  putsItToAPerson,
  routeAfterRun,
} from '@work/domain/services/route-after-run';
import type { OrderedAt } from '@work/domain/services/run-order';
import {
  repositoriesReviewedOrAll,
  type TaskCheckout,
} from '@work/domain/services/task-checkouts';
import { trialRepositoriesBlockOf } from '@work/domain/services/trialability';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Resume } from '@work/domain/value-objects/resume.vo';
import type { UntrialableReason } from '@work/domain/value-objects/untrialable-reason';

interface StartedCheckoutFact {
  readonly checkedOutAt: string;
  readonly repository: Repository | null;
  readonly commit: string;
  /** The commit its base branch was at when the original started, where the runner recorded it. */
  readonly base?: string | null;
}

export interface TrialOriginal {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly archive: string | null;
  readonly startedAt: Date;
  readonly checkouts: readonly StartedCheckoutFact[];
}

export interface TrialTaskBranch {
  readonly branch: Branch;
  readonly base: Branch | null;
}

interface TrialCheckoutPlan {
  readonly repository: Repository;
  readonly commit: string;
  /** Where the original saw its base branch, where the runner recorded it. */
  readonly base?: string;
}

export interface TrialPlan {
  readonly at: OrderedAt;
  readonly checkouts: readonly TrialCheckoutPlan[];
  readonly movesOnAfter: readonly string[];
}

const untrialable = (
  original: TrialOriginal,
  reason: UntrialableReason,
  description: string,
): never => {
  throw new UntrialableRunError(original.runId.value, reason, description);
};

// A trial starts on the task's branch at the original's commit, as the live run did, so its briefing holds.
const checkoutsAt = (
  original: TrialOriginal,
  briefed: BriefedTask,
  task: TrialTaskBranch,
  candidate: LineMap,
): TaskCheckout[] => {
  const repositories = repositoriesReviewedOrAll(briefed.reviewing, candidate);
  const block = trialRepositoriesBlockOf({
    checkouts: original.checkouts,
    reviewing: briefed.reviewing,
    line: candidate,
  });

  if (block) {
    untrialable(original, block.reason, block.description);
  }

  const diffOf = briefed.reviewing ? 'commits' : 'worktree';

  return original.checkouts.flatMap((each) =>
    repositories
      .filter((repository) => each.repository?.equals(repository) ?? false)
      .map((repository) => ({
        repository,
        branch: briefed.reviewing ? null : task.branch,
        base: briefed.reviewing ? null : task.base,
        ref: each.commit,
        diffOf,
        setup: candidate.repositories.setupOf(repository),
      })),
  );
};

const NOT_DEFERRED = {
  awaitingReview: false,
  deferredMoveTo: null,
  onHold: false,
} as const;

const movesOnAfter = (candidate: LineMap, stationId: StationId): string[] =>
  [
    ...new Set([
      ...candidate.optionsFrom(stationId).map((each) => each.word),
      HANDOVER_TO_FINISH,
    ]),
  ]
    .map((word) => word.toLowerCase())
    .filter((word) => {
      const routing = routeAfterRun(
        HandoverFor.resolve(Handover.of({ next: word }), candidate, stationId),
        candidate,
        NOT_DEFERRED,
      );

      return !putsItToAPerson(routing);
    });

export const trialPlanFor = ({
  original,
  briefed,
  task,
  candidate,
}: {
  original: TrialOriginal;
  briefed: BriefedTask;
  task: TrialTaskBranch;
  candidate: LineMap;
}): TrialPlan => {
  if (!candidate.stationAt(original.stationId)) {
    untrialable(
      original,
      'not-at-the-station',
      `The candidate line has no station ${original.stationId.value}.`,
    );
  }

  const checkouts = checkoutsAt(original, briefed, task, candidate);

  return {
    at: {
      stationId: original.stationId,
      resume: Resume.of({}),
      checkouts,
    },
    checkouts: checkouts.map((each, at) => {
      // The trial serves the base branch where the original saw it, not where either clock puts it (R11-P3-12).
      const base = original.checkouts.find(
        (started) => started.repository?.equals(each.repository) ?? false,
      )?.base;

      return {
        repository: each.repository,
        commit: original.checkouts[at]?.commit ?? '',
        ...(nonEmpty(base) ? { base } : {}),
      };
    }),
    movesOnAfter: movesOnAfter(candidate, original.stationId),
  };
};
