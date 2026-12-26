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
import type { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import type { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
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
   * An earlier check answers the newest push of a pull request again, so the
   * checks that still run for its other changes stop, all with the answer or
   * none. Any other push it answers stops none. The set is locked last, as
   * whoever locks both does: no check starts between the last look and the
   * answer. If one started or answered since the head was read, nothing is
   * stopped and the request looks again.
   */
  async answersAgain(id: ReplayCheckId, push: AskedPush): Promise<void> {
    if (!push.isNewest) {
      return;
    }

    const { ref } = push;

    await this.transaction.inTransaction(async () => {
      const check = await this.standing(id, push.ref);

      if (!check) {
        return;
      }

      const ofPullRequest = await this.ofPullRequest(check, ref);

      this.stillNewest(push, ofPullRequest, id);

      for (const each of ofPullRequest) {
        if (each.id.equals(id)) {
          await this.answered(id, push);
        }
        if (
          check.takesPlaceOf(each, ref.pullRequest) &&
          !each.isOfCommit(ref)
        ) {
          await this.stop(each.id, push);
        }
      }

      await this.sets.locked(check.setId);

      if (
        push.isFollowedBy(await this.ofPullRequest(check, ref)) ||
        (await this.stopsOthers(check.change, check, ref))
      ) {
        throw new ReplayCheckReplacedError(id.value);
      }
    });
  }

  // Whether an answer with a check of this change would stop another of the pull request.
  async stopsOthers(
    change: CheckedChange,
    at: Pick<ReplayCheck, 'station'>,
    ref: PlannedRef,
  ): Promise<boolean> {
    for (const other of await this.ofPullRequest(at, ref)) {
      if (
        !other.checks(change) &&
        !other.isOfCommit(ref) &&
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
    asking: PlannedRef,
  ): Promise<boolean> {
    return check.wasReplacedAmong(
      await this.ofPullRequest(check, check.ref),
      asking,
      standingOf(evaluated),
    );
  }

  private stillNewest(
    push: AskedPush,
    checks: readonly ReplayCheck[],
    id: ReplayCheckId,
  ): void {
    if (push.isOutdatedBy(checks)) {
      throw new ReplayCheckReplacedError(id.value);
    }
  }

  private async answered(id: ReplayCheckId, push: AskedPush): Promise<void> {
    const check = await this.checks.locked(id);

    if (!check) {
      return;
    }

    this.stillNewest(push, [check], id);

    const answered = check.answeredAgain(
      standingOf(await this.evaluations.toStop(check)),
    );

    if (answered !== check) {
      await this.checks.save(answered);
    }
  }

  private async standing(
    id: ReplayCheckId,
    asking: PlannedRef,
  ): Promise<ReplayCheck | null> {
    const check = await this.checks.find(id);

    if (
      check &&
      (await this.wasReplaced(
        check,
        await this.evaluations.toStop(check),
        asking,
      ))
    ) {
      throw new ReplayCheckReplacedError(id.value);
    }

    return check;
  }

  private async ofPullRequest(
    { station }: Pick<ReplayCheck, 'station'>,
    { pullRequest }: PlannedRef,
  ): Promise<readonly ReplayCheck[]> {
    return pullRequest === null
      ? []
      : this.checks.ofPullRequest(station.stationId, pullRequest);
  }

  // Locks the check before its replay, as the starts of both its replay and its baseline do, so neither starts any more unless it has by then. A baseline that has started goes on, for a later check to measure against. Each check in a transaction of its own, so it never holds one while it waits for another.
  private stop(id: ReplayCheckId, push?: AskedPush): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const check = await this.checks.locked(id);

      if (!check) {
        return;
      }

      if (push) {
        this.stillNewest(push, [check], id);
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
