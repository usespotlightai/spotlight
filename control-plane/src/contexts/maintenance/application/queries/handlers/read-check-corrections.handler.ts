import type { CheckCorrectionsDto } from '@maintenance/application/dto/maintenance.dto';
import type { ReadCheckCorrectionsQuery } from '@maintenance/application/queries/read-check-corrections.query';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import { checkCorrectionOf } from '@maintenance/application/services/pattern-views.service';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadCheckCorrectionsHandler implements QueryHandlerPort<
  ReadCheckCorrectionsQuery,
  CheckCorrectionsDto
> {
  constructor(
    private readonly runs: CheckedRuns,
    private readonly corrections: CorrectionRepository,
  ) {}

  async execute(
    query: ReadCheckCorrectionsQuery,
  ): Promise<CheckCorrectionsDto> {
    try {
      const { pattern, setups, replayedAsOf } = await this.runs.held(
        query.runId,
        query.runnerId,
      );
      const members = replayedAsOf
        ? pattern.membersAsOf(replayedAsOf)
        : pattern.members;
      const corrections = await this.corrections.find(
        members.map((each) => each.correctionId),
      );

      return {
        patternId: pattern.id.value,
        summary: pattern.summary,
        setups: Object.fromEntries(setups),
        corrections: corrections.map(checkCorrectionOf),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
