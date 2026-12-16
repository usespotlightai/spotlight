import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import type { SideBySideJudgingRepository } from '@replays/domain/repositories/side-by-side-judging.repository';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface SideBySideJudgingRequest {
  readonly run: RunId;
  readonly other: RunId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly criteria: JudgeCriteria;
  readonly reference: AcceptedReference;
  // The judge the runs' reading was started under, whose sessions alone judge them.
  readonly judgedBy: string;
}

export type SideBySideJudgingAnswer = 'requested';

export class RequestSideBySideJudging {
  constructor(
    private readonly judgings: SideBySideJudgingRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async request(
    request: SideBySideJudgingRequest,
  ): Promise<SideBySideJudgingAnswer> {
    try {
      await this.transaction.inTransaction(() =>
        this.judgings.add(
          SideBySideJudging.requested({
            runId: request.run,
            otherRunId: request.other,
            workspaceId: request.workspaceId,
            teamId: request.teamId,
            criteria: request.criteria,
            reference: request.reference.run,
            referenceStacks: request.reference.stacks,
            judgedBy: request.judgedBy,
            now: this.clock.now(),
          }),
        ),
      );
    } catch (error) {
      if (!(error instanceof SideBySideJudgingVersionConflictError)) {
        throw error;
      }
    }

    return 'requested';
  }
}
