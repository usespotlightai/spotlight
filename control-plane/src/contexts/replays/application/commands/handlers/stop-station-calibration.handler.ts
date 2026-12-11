import type { StopStationCalibrationCommand } from '@replays/application/commands/stop-station-calibration.command';
import {
  REPLAY_REVISION_ATTEMPTS,
  REPLAY_REVISION_PAUSE_MS,
} from '@replays/application/services/replay-revisions';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { UnknownReplayError } from '@replays/domain/exceptions/unknown-replay.error';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { keptBySearch } from '@replays/domain/services/kept-calibration';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// A person stops a calibration of the station: its queued replay runs are dropped and its runs in flight are cancelled.
export class StopStationCalibrationHandler implements CommandHandlerPort<
  StopStationCalibrationCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly replays: ReplayRepository,
    private readonly searches: SearchRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: StopStationCalibrationCommand,
  ): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const replay = await this.access.replayOn(access, command.replayId);

      if (!replay.station.stationId.equals(StationId.of(command.stationId))) {
        throw new UnknownReplayError(command.replayId);
      }
      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const by = ChangeActor.of(command.actor, replay.workspaceId);

      for (let attempt = 1; ; attempt++) {
        try {
          await this.transaction.inTransaction(async () => {
            const fresh = await this.replays.find(replay.id);

            if (!fresh) {
              throw new UnknownReplayError(command.replayId);
            }

            const search = fresh.searchId
              ? await this.searches.find(fresh.searchId)
              : null;

            await this.replays.save(
              fresh.stopCalibration(
                this.clock.now(),
                by,
                keptBySearch(fresh, search),
              ),
            );
          });

          return { outcome: 'updated', id: replay.id.value };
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
}
