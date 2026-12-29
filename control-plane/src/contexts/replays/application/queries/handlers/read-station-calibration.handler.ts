import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';
import type {
  StationCalibrationDto,
  StationOracleDto,
} from '@replays/application/dto/station-calibration.dto';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { ReadStationCalibrationQuery } from '@replays/application/queries/read-station-calibration.query';
import {
  moneyView,
  oracleView,
} from '@replays/application/queries/views/replay-views';
import { calibratedWithCaveat } from '@replays/application/rendering/skip-advice';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { successAtThresholdOf } from '@replays/domain/services/accepted-pass-rule';
import {
  type CalibrationStatus,
  caveatOf,
} from '@replays/domain/services/calibration-status';
import { sidesReadOf } from '@replays/domain/services/replay-calibration';
import { replaySpentSoFar } from '@replays/domain/services/spent-so-far';
import { judgeStatusOf } from '@replays/domain/value-objects/team-judge.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const calibrationView = (
  set: ReplaySet,
  status: CalibrationStatus,
  calibrations: ReplayCalibrations,
  judging: JudgeStatusDto,
  oracle: StationOracleDto | null,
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
    oracle,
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
    private readonly healths: Pick<SetHealths, 'oracleOf'>,
    private readonly replays: Pick<ReplayRepository, 'find'>,
    private readonly judgeSpends: Pick<ReplayJudgeSpendRepository, 'ofReplays'>,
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

      const [judge, oracle] = await Promise.all([
        this.judges.of(set.station.teamId),
        this.oracleAt(set),
      ]);

      return calibrationView(
        set,
        status,
        this.calibrations,
        judgeStatusOf(judge),
        oracle,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The set's health says what the replay with the answer read; what it cost is on the replay and in the judging ledger.
  private async oracleAt(set: ReplaySet): Promise<StationOracleDto | null> {
    const reading = await this.healths.oracleOf(set);
    const replay = reading && (await this.replays.find(reading.replayId));

    if (!reading || !replay) {
      return null;
    }

    const judged = await this.judgeSpends.ofReplays([replay.id]);

    return {
      ...oracleView(reading),
      startedAt: replay.startedAt.toISOString(),
      endedAt: replay.endedAt?.toISOString() ?? null,
      spent: moneyView(
        replaySpentSoFar(
          replay,
          judged.map((each) => each.spent),
        ),
      ),
      ceiling: moneyView(replay.ceiling),
    };
  }
}
