import type { StartStationCalibrationCommand } from '@replays/application/commands/start-station-calibration.command';
import type { StationCalibrationStarted } from '@replays/application/dto/station-calibration.dto';
import { calibrationPauseText } from '@replays/application/rendering/calibration-pause.text';
import { calibrationStartRefusal } from '@replays/application/rendering/station-change-refusals';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { pauseRaiseOf } from '@replays/domain/services/calibration-resume';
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

      if ('replayId' in started) {
        return { outcome: started.outcome, id: started.replayId.value };
      }
      if (started.outcome === 'paused') {
        return {
          outcome: 'paused',
          detail: calibrationPauseText(started.pause),
          raise: pauseRaiseOf(started.pause),
        };
      }

      return started.outcome === 'too-few-tasks' ||
        started.outcome === 'too-few-sent-back' ||
        started.outcome === 'ceiling-too-low' ||
        started.outcome === 'over-month' ||
        started.outcome === 'awaiting-live-runs'
        ? {
            outcome: started.outcome,
            detail: calibrationStartRefusal(started),
            raise: started.outcome === 'ceiling-too-low' ? started.raise : null,
          }
        : started;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
