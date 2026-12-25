import type { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import type {
  CheckStopping,
  ReplayCheck,
} from '@replays/domain/aggregates/replay-check.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';

export interface CheckToStop {
  readonly check: ReplayCheck;
  readonly stopping: CheckStopping;
}

// Reads a check that is about to stop, once no other can save it or the replays that stop with it.
export class StoppingChecks {
  constructor(
    private readonly checks: Pick<ReplayCheckRepository, 'locked' | 'ofSet'>,
    private readonly replays: Pick<ReplayRepository, 'lockedMany'>,
    private readonly evaluations: CheckEvaluations,
  ) {}

  // Locks the check, then the replays it stops, before it reads what the stop is decided by. While their runs start, their replays are saved again and again, and a stop that only reads them would always be too late. Two checks that share a baseline are stopped one after the other, so the later one sees that no other check measures against it any more.
  async locked(id: ReplayCheckId): Promise<CheckToStop | null> {
    const check = await this.checks.locked(id);

    if (!check) {
      return null;
    }

    await this.replays.lockedMany(await this.evaluations.stoppableOf(check));

    const evaluated = await this.evaluations.toStop(check);
    const baseline = evaluated.baseline ?? evaluated.baselineToUse;

    return {
      check,
      stopping: {
        result: evaluated.evaluation.result,
        replay: evaluated.replay,
        baseline,
        baselineMeasuredByOthers:
          baseline !== null && (await this.measuredByOthers(check, baseline)),
      },
    };
  }

  private async measuredByOthers(
    check: ReplayCheck,
    baseline: Replay,
  ): Promise<boolean> {
    for (const other of await this.checks.ofSet(check.setId)) {
      // Asked first, so a check that could never keep it running is not evaluated.
      if (other.id.equals(check.id) || !other.mayKeepBaselineRunning) {
        continue;
      }

      const measured = await this.evaluations.toStop(other);

      if (
        other.keepsRunning(baseline, {
          result: measured.evaluation.result,
          baseline: measured.baseline ?? measured.baselineToUse,
        })
      ) {
        return true;
      }
    }

    return false;
  }
}
