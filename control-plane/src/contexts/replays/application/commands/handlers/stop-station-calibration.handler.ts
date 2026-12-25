import type { StopStationCalibrationCommand } from '@replays/application/commands/stop-station-calibration.command';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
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

      const stopped = await reviseReplay(
        this.replays,
        this.transaction,
        this.clock,
        () => this.replays.locked(replay.id),
        async (locked) =>
          locked.stopCalibration(
            this.clock.now(),
            by,
            keptBySearch(
              locked,
              locked.searchId
                ? await this.searches.find(locked.searchId)
                : null,
            ),
          ),
      );

      if (!stopped) {
        throw new UnknownReplayError(command.replayId);
      }

      return { outcome: 'updated', id: replay.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
