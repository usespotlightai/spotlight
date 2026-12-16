import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';
import type { StationCalibrationDto } from '@replays/application/dto/station-calibration.dto';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { ReadStationCalibrationQuery } from '@replays/application/queries/read-station-calibration.query';
import { calibratedWithCaveat } from '@replays/application/rendering/skip-advice';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import { successAtThresholdOf } from '@replays/domain/services/accepted-pass-rule';
import {
  type CalibrationStatus,
  caveatOf,
} from '@replays/domain/services/calibration-status';
import { sidesReadOf } from '@replays/domain/services/replay-calibration';
import { judgeStatusOf } from '@replays/domain/value-objects/team-judge.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const calibrationView = (
  set: ReplaySet,
  status: CalibrationStatus,
  calibrations: ReplayCalibrations,
  judging: JudgeStatusDto,
): StationCalibrationDto => {
  const { standard } = calibrations;
  const calibration = status.kind === 'missing' ? null : status.calibration;
  const caveat = caveatOf(status, standard);

  return {
    stationId: set.station.stationId.value,
    setId: set.id.value,
    status: status.kind,
    shortfalls:
      status.kind === 'off-live' || status.kind === 'borderline'
        ? status.shortfalls
        : [],
    borderlines: caveat?.borderlines ?? [],
    caveat: caveat && calibratedWithCaveat(caveat),
    sidesRead: calibration ? sidesReadOf(calibration.figures, standard) : [],
    reading: calibration && {
      replayId: calibration.replayId.value,
      fingerprint: calibration.fingerprint.value,
      rubricVersion: calibration.rubricVersion,
      measuredAt: calibration.measuredAt.toISOString(),
      ...calibration.figures,
      passRule: calibration.passRule && {
        ...calibration.passRule,
        successAtThreshold: successAtThresholdOf(
          calibration.passRule,
          calibration.figures.runs,
        ),
      },
    },
    measuringReplayId: status.measuring?.value ?? null,
    refuses: standard.refuses,
    minSuccess: standard.minSuccess,
    maxSentBackSuccess: standard.maxSentBackSuccess,
    maxDiscordance: standard.maxDiscordance,
    minTasks: standard.minTasks,
    judge: judging,
    minSideTasks: standard.minSideTasks,
  };
};

export class ReadStationCalibrationHandler implements QueryHandlerPort<
  ReadStationCalibrationQuery,
  StationCalibrationDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly calibrations: ReplayCalibrations,
    private readonly judges: JudgesPort,
  ) {}

  async execute(
    query: ReadStationCalibrationQuery,
  ): Promise<StationCalibrationDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const set = await this.access.setOfStationOn(access, query.stationId);
      const status = await this.calibrations.statusOf(set);

      if (!status) {
        throw new UnknownStationError(query.stationId);
      }

      return calibrationView(
        set,
        status,
        this.calibrations,
        judgeStatusOf(await this.judges.of(set.station.teamId)),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
