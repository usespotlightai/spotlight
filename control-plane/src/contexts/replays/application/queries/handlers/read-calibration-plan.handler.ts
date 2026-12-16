import type { CalibrationPlanDto } from '@replays/application/dto/calibration-plan.dto';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { ReadCalibrationPlanQuery } from '@replays/application/queries/read-calibration-plan.query';
import {
  ceilingRaiseView,
  moneyView,
} from '@replays/application/queries/views/replay-views';
import { calibrationPlanRefusal } from '@replays/application/rendering/calibration-plan-refusal.text';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { ReplayCheckUnconfiguredError } from '@replays/domain/exceptions/replay-check-unconfigured.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { judgeStatusOf } from '@replays/domain/value-objects/team-judge.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadCalibrationPlanHandler implements QueryHandlerPort<
  ReadCalibrationPlanQuery,
  CalibrationPlanDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly calibrations: Pick<ReplayCalibrations, 'planOf'>,
    private readonly pullRequests: Pick<
      ConfigPullRequestRepository,
      'raisesAt'
    >,
    private readonly judges: JudgesPort,
  ) {}

  async execute(query: ReadCalibrationPlanQuery): Promise<CalibrationPlanDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const station = await this.access.stationAt(access, query.stationId);
      const set = await this.access.setOfStationOn(access, query.stationId);
      const judge = await this.judges.of(set.station.teamId);
      const planning = await this.calibrations.planOf(set);

      if (!planning) {
        throw new ReplayCheckUnconfiguredError(station.lineKey);
      }

      const { plan, refusal, raise, resumes } = planning;
      const open = raise
        ? await this.pullRequests.raisesAt(set.station.stationId)
        : [];

      return {
        stationId: set.station.stationId.value,
        tasks: plan.tasks,
        repeats: plan.repeats,
        runs: plan.runs,
        expected: plan.expected && moneyView(plan.expected),
        perRun: plan.perRun && moneyView(plan.perRun),
        paidRuns: plan.paidRuns,
        judging: plan.judging && moneyView(plan.judging),
        ceiling: moneyView(plan.ceiling),
        needed: plan.needed && moneyView(plan.needed),
        refusal: refusal && calibrationPlanRefusal(refusal),
        raise: ceilingRaiseView(raise, open),
        resumes: resumes && {
          replayId: resumes.replayId.value,
          runs: resumes.runs,
          needed: resumes.needed && moneyView(resumes.needed),
        },
        judge: judgeStatusOf(judge),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
