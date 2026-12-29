import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { UnbackedClaim } from '@work/domain/services/claimed-checks';
import { HandoverFor } from '@work/domain/services/handover-for';
import {
  putsItToAPerson,
  routeAfterRun,
} from '@work/domain/services/route-after-run';
import {
  checkoutsOf,
  type TaskCheckout,
} from '@work/domain/services/task-checkouts';
import type { Handover } from '@work/domain/value-objects/handover.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import type { RunResult } from '@work/domain/value-objects/run-result.vo';

export type TurnDecision =
  | {
      readonly kind: 'keep';
      readonly handover: ResolvedHandover;
      readonly runAsked: boolean;
    }
  | { readonly kind: 'resume'; readonly checkouts: readonly TaskCheckout[] }
  | { readonly kind: 'route'; readonly handover: ResolvedHandover };

export const TurnDecision = {
  after(turn: {
    readonly task: Task;
    readonly line: LineMap | null;
    readonly outcome: RunResult;
    readonly handover: Handover | null;
    readonly lastWords: string | null;
    readonly stopRequested: boolean;
    readonly unbacked?: readonly UnbackedClaim[];
  }): TurnDecision {
    const { task, line } = turn;
    const handover = HandoverFor.after({
      outcome: turn.outcome,
      handover: turn.handover,
      line,
      currentStation: task.stationId,
      lastWords: turn.lastWords,
      unbacked: turn.unbacked,
      stopRequested: turn.stopRequested,
    });

    if (turn.stopRequested || !turn.outcome.handsOver) {
      return { kind: 'route', handover };
    }

    const routing = routeAfterRun(handover, line, task);
    const asksAPerson = task.awaitingReview || putsItToAPerson(routing);

    if (!asksAPerson) {
      return { kind: 'route', handover };
    }

    if (task.unacknowledged.length > 0) {
      return {
        kind: 'resume',
        checkouts: line ? checkoutsOf(task, line) : [],
      };
    }

    return {
      kind: 'keep',
      handover,
      runAsked: routing.kind === 'ask' && routing.runAsked,
    };
  },
};
