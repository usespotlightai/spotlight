import type { StopReplayCheckCommand } from '@replays/application/commands/stop-replay-check.command';
import type { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import {
  REPLAY_REVISION_ATTEMPTS,
  REPLAY_REVISION_PAUSE_MS,
} from '@replays/application/services/replay-revisions';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { UnknownReplayCheckError } from '@replays/domain/exceptions/unknown-replay-check.error';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StopReplayCheckHandler implements CommandHandlerPort<
  StopReplayCheckCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly checks: ReplayCheckRepository,
    private readonly replays: ReplayRepository,
    private readonly evaluations: CheckEvaluations,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: StopReplayCheckCommand): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const id = ReplayCheckId.of(command.checkId);
      const check = await this.checks.find(id);

      if (!check || !access.sees(check.station)) {
        throw new UnknownReplayCheckError(command.checkId);
      }
      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const by = ChangeActor.of(command.actor, check.workspaceId);

      for (let attempt = 1; ; attempt++) {
        try {
          await this.transaction.inTransaction(() => this.stop(id, by));

          return { outcome: 'updated', id: check.id.value };
        } catch (error) {
          if (
            !(error instanceof ReplayVersionConflictError) ||
            attempt >= REPLAY_REVISION_ATTEMPTS
          ) {
            throw error;
          }
          await this.clock.sleep(attempt * REPLAY_REVISION_PAUSE_MS);
        }
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // Locks the check, then the replays it stops, before it reads what it decides by. While their runs start, their replays are saved again and again, and a stop that only reads them would always be too late. Two checks that share a baseline are stopped one after the other, so the later one sees that no other check measures against it any more.
  private async stop(id: ReplayCheckId, by: ChangeActor): Promise<void> {
    const check = await this.checks.locked(id);

    if (!check) {
      throw new UnknownReplayCheckError(id.value);
    }

    await this.replays.lockedMany(await this.evaluations.stoppableOf(check));

    const evaluated = await this.evaluations.toStop(check);
    const baseline = evaluated.baseline ?? evaluated.baselineToUse;
    const at = this.clock.now();
    const stopped = check.stop(
      {
        result: evaluated.evaluation.result,
        replay: evaluated.replay,
        baseline,
        baselineMeasuredByOthers:
          baseline !== null && (await this.measuredByOthers(check, baseline)),
      },
      by,
      at,
    );

    for (const each of stopped.replays) {
      await this.replays.save(each.stop(at, by, 'requested'));
    }
    await this.checks.save(stopped.check);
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
