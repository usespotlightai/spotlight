import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import {
  type ClaimMarks,
  claimAttemptsOf,
  ONE_CLAIM_MARK,
} from '@replays/domain/value-objects/judging-attempt';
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
  // The claim of the pattern the run's search aims at, which the judge marks on its own as well, as many times as the search asks.
  readonly claim?: string | null;
  readonly claimMarks?: ClaimMarks;
}

export type ChangeJudgingAnswer = 'requested';

export type ChangeJudgingAgainAnswer = 'requested' | 'unjudged';

export class RequestChangeJudging {
  constructor(
    private readonly judgings: ChangeJudgingRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  // With a claim, each mark of it on the run too, judged on its own against the same reference.
  async request(request: ChangeJudgingRequest): Promise<ChangeJudgingAnswer> {
    await this.transaction.inTransaction(async () => {
      if (!(await this.judgings.of(request.run, 1))) {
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
      }

      const claim = request.claim ?? null;

      if (claim === null) {
        return;
      }
      for (const attempt of claimAttemptsOf(
        request.claimMarks ?? ONE_CLAIM_MARK,
      )) {
        if (!(await this.judgings.of(request.run, attempt))) {
          await this.judgings.add(
            ChangeJudging.claimMarking({
              runId: request.run,
              attempt,
              workspaceId: request.workspaceId,
              teamId: request.teamId,
              claim,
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
