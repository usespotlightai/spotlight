import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// How long a paused calibration waits before Spotlight looks at its budget again, besides when its line changes or a search ends; the month turning over is caught within it.
export const PAUSED_LOOK_EVERY_MS = 10 * 60 * 1000;

/**
 * Takes each paused calibration up again once its budget allows: a sized ceiling once the line's search month holds
 * the rest, a written one once Terraform raised it that high. It waits in between rather than trying and failing, and
 * ends a calibration whose station config or team judge changed since it paused.
 */
export class ResumePausedCalibrations implements PendingJobsPort {
  readonly name = 'Resuming paused calibrations';

  #lookedAt: number | null = null;

  constructor(
    private readonly replays: Pick<ReplayRepository, 'paused' | 'find'>,
    private readonly sets: Pick<ReplaySetRepository, 'locked'>,
    private readonly calibrations: Pick<ReplayCalibrations, 'takeUp'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now().getTime();

    if (
      this.#lookedAt !== null &&
      now - this.#lookedAt < PAUSED_LOOK_EVERY_MS
    ) {
      return;
    }

    this.#lookedAt = now;
    await this.lookAt(() => true);
  }

  // The line's replay_check ceiling, its search month or a station's config may have changed: its paused calibrations are looked at now.
  async lineChanged(lineId: LineId): Promise<void> {
    await this.lookAt((each) => each.station.lineId.equals(lineId));
  }

  // A search that ended gives its station back, so the calibrations it kept waiting are looked at at once. That no other search starts first is the gate's to see to, not this look's. A search that starts to wait for new failing runs gives its station back too, but does not end: the timed look finds what it kept waiting.
  async searchEnded(workspaceId: WorkspaceId): Promise<void> {
    await this.lookAt((each) => each.workspaceId.equals(workspaceId));
  }

  private async lookAt(which: (replay: Replay) => boolean): Promise<void> {
    for (const paused of (await this.replays.paused()).filter(which)) {
      await this.look(paused).catch((error: unknown) =>
        this.logger.warn(
          { err: error, replayId: paused.id.value },
          'A paused calibration could not be looked at; Spotlight looks again later',
        ),
      );
    }
  }

  private async look(seen: Replay): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        // The locked set lets one look take the replay up.
        const set = await this.sets.locked(seen.setId);
        const replay = await this.replays.find(seen.id);

        if (!set || !replay?.isPaused || !replay.isResumable) {
          return;
        }

        await this.calibrations.takeUp(
          replay,
          set,
          ChangeActor.spotlight(replay.workspaceId),
        );
      });
    } catch (error) {
      // A run that ended meanwhile changed it; the next look reads it again.
      if (!(error instanceof ReplayVersionConflictError)) {
        throw error;
      }
    }
  }
}
