import type { StartStationCalibrationCommand } from '@replays/application/commands/start-station-calibration.command';
import type { StationCalibrationStarted } from '@replays/application/dto/station-calibration.dto';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StartStationCalibrationHandler implements CommandHandlerPort<
  StartStationCalibrationCommand,
  StationCalibrationStarted
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly calibrations: ReplayCalibrations,
  ) {}

  async execute(
    command: StartStationCalibrationCommand,
  ): Promise<StationCalibrationStarted> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const set = await this.access.setOfStationOn(access, command.stationId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const started = await this.calibrations.start(
        set,
        ChangeActor.of(command.actor, set.workspaceId),
      );

      return 'replayId' in started
        ? { outcome: started.outcome, id: started.replayId.value }
        : started;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
