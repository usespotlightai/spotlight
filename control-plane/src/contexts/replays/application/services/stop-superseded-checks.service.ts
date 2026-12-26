import type {
  CheckEvaluations,
  EvaluatedCheck,
} from '@replays/application/services/check-evaluations.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { ReplayCheckReplacedError } from '@replays/domain/exceptions/replay-check-replaced.error';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

const standingOf = ({ evaluation, replay, baseline }: EvaluatedCheck) => ({
  result: evaluation.result,
  replay,
  baseline,
});

export class StopSupersededChecks {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly evaluations: CheckEvaluations,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async started(event: ReplayCheckStarted): Promise<void> {
    const check = await this.checks.find(event.checkId);

    if (!check) {
      return;
    }

    for (const earlier of await this.ofPullRequest(check, check.ref)) {
      if (check.supersedes(earlier)) {
        await this.stop(earlier.id);
      }
    }
  }

  /**
   * An earlier check answers a push of its change again, so the checks that
   * still run for the other changes of that pull request stop, all with the
   * answer or none. The set is locked last, as whoever locks both does: no
   * check starts between the last look and the answer. If one started before
   * that look, or a later push replaced the check, nothing is stopped and
   * the request looks again.
   */
  answersAgain(id: ReplayCheckId, ref: PlannedRef): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const check = await this.standing(id);

      if (!check) {
        return;
      }

      for (const other of await this.ofPullRequest(check, ref)) {
        if (check.takesPlaceOf(other, ref.pullRequest)) {
          await this.stop(other.id);
        }
      }

      await this.sets.locked(check.setId);
      await this.standing(id);

      if (await this.stopsOthers(id, ref)) {
        throw new ReplayCheckReplacedError(id.value);
      }
    });
  }

  // Whether an answer by this check would stop another.
  async stopsOthers(id: ReplayCheckId, ref: PlannedRef): Promise<boolean> {
    const check = await this.checks.find(id);

    for (const other of check ? await this.ofPullRequest(check, ref) : []) {
      if (
        check?.takesPlaceOf(other, ref.pullRequest) &&
        other.givesWay(standingOf(await this.evaluations.toStop(other)))
      ) {
        return true;
      }
    }

    return false;
  }

  async wasReplaced(
    check: ReplayCheck,
    evaluated: EvaluatedCheck,
  ): Promise<boolean> {
    return check.wasReplacedAmong(
      await this.ofPullRequest(check, check.ref),
      standingOf(evaluated),
    );
  }

  private async standing(id: ReplayCheckId): Promise<ReplayCheck | null> {
    const check = await this.checks.find(id);

    if (
      check &&
      (await this.wasReplaced(check, await this.evaluations.toStop(check)))
    ) {
      throw new ReplayCheckReplacedError(id.value);
    }

    return check;
  }

  private async ofPullRequest(
    check: ReplayCheck,
    { pullRequest }: PlannedRef,
  ): Promise<readonly ReplayCheck[]> {
    return pullRequest === null
      ? []
      : this.checks.ofPullRequest(check.station.stationId, pullRequest);
  }

  // Locks the check before its replay, as the starts of both its replay and its baseline do, so neither starts any more unless it has by then. A baseline that has started goes on, for a later check to measure against. Each check in a transaction of its own, so it never holds one while it waits for another.
  private stop(id: ReplayCheckId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const check = await this.checks.locked(id);

      if (!check) {
        return;
      }

      await this.replays.lockedMany(check.replayId ? [check.replayId] : []);

      const at = this.clock.now();
      const replaced = check.replaced(
        standingOf(await this.evaluations.toStop(check)),
        at,
      );

      if (replaced.replay) {
        await this.replays.save(
          replaced.replay.stop(
            at,
            ChangeActor.spotlight(check.workspaceId),
            'superseded',
          ),
        );
      }
      if (replaced.check !== check) {
        await this.checks.save(replaced.check);
      }
    });
  }
}
