import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { CLAIM_ATTEMPTS } from '@replays/domain/value-objects/judging-attempt';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ChangeJudgingRequest {
  readonly run: RunId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly criteria: JudgeCriteria;
  readonly reference: AcceptedReference;
}

export type ChangeJudgingAnswer = 'requested';

export type ChangeJudgingAgainAnswer = 'requested' | 'unjudged';

export class RequestChangeJudging {
  constructor(
    private readonly judgings: ChangeJudgingRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async request(request: ChangeJudgingRequest): Promise<ChangeJudgingAnswer> {
    await this.transaction.inTransaction(async () => {
      if (await this.judgings.of(request.run, 1)) {
        return;
      }

      await this.judgings.add(
        ChangeJudging.requested({
          runId: request.run,
          workspaceId: request.workspaceId,
          teamId: request.teamId,
          criteria: request.criteria,
          reference: request.reference.run,
          referenceStacks: request.reference.stacks,
          now: this.clock.now(),
        }),
      );
    });

    return 'requested';
  }

  // Each mark of a search's pattern claim on the run, judged on its own.
  async requestClaim(
    request: Omit<ChangeJudgingRequest, 'criteria'> & {
      readonly claim: string;
    },
  ): Promise<ChangeJudgingAnswer> {
    await this.transaction.inTransaction(async () => {
      for (const attempt of CLAIM_ATTEMPTS) {
        if (!(await this.judgings.of(request.run, attempt))) {
          await this.judgings.add(
            ChangeJudging.claimMarking({
              runId: request.run,
              attempt,
              workspaceId: request.workspaceId,
              teamId: request.teamId,
              claim: request.claim,
              reference: request.reference.run,
              referenceStacks: request.reference.stacks,
              now: this.clock.now(),
            }),
          );
        }
      }
    });

    return 'requested';
  }

  requeue(run: RunId): Promise<ChangeJudgingAgainAnswer> {
    return this.transaction.inTransaction(async () => {
      const first = await this.judgings.of(run, 1);

      if (!first?.judgedAt) {
        return 'unjudged';
      }
      if (!(await this.judgings.of(run, 2))) {
        await this.judgings.add(first.requeued(this.clock.now()));
      }

      return 'requested';
    });
  }
}
