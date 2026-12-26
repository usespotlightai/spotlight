import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import {
  type ClaimMarking,
  claimAttemptsOf,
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
  // The judge the run's reading was started under, whose sessions alone judge it.
  readonly judgedBy: string;
  // The claim of the pattern the run's search aims at, which the judge marks on its own as well, as many times as the search asks.
  readonly claim?: ClaimMarking | null;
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
      const first = await this.judgings.of(request.run, 1);

      if (first) {
        // A judging the replay's ceiling stopped before any session is asked for again as the replay resumed.
        const reopened = first.reopened(request.judgedBy, this.clock.now());

        if (reopened !== first) {
          await this.judgings.save(reopened);
        }
      } else {
        await this.judgings.add(
          ChangeJudging.requested({
            runId: request.run,
            workspaceId: request.workspaceId,
            teamId: request.teamId,
            criteria: request.criteria,
            reference: request.reference.run,
            referenceStacks: request.reference.stacks,
            judgedBy: request.judgedBy,
            now: this.clock.now(),
          }),
        );
      }

      const claim = request.claim ?? null;

      if (claim === null) {
        return;
      }
      for (const attempt of claimAttemptsOf(claim.marks)) {
        if (!(await this.judgings.of(request.run, attempt))) {
          await this.judgings.add(
            ChangeJudging.claimMarking({
              runId: request.run,
              attempt,
              workspaceId: request.workspaceId,
              teamId: request.teamId,
              claim: claim.text,
              reference: request.reference.run,
              referenceStacks: request.reference.stacks,
              judgedBy: request.judgedBy,
              now: this.clock.now(),
            }),
          );
        }
      }
    });

    return 'requested';
  }

  async wasRequested(run: RunId): Promise<boolean> {
    const first = await this.judgings.of(run, 1);

    return first !== null && !first.endedUnasked;
  }

  requeue(run: RunId, judgedBy: string): Promise<ChangeJudgingAgainAnswer> {
    return this.transaction.inTransaction(async () => {
      const first = await this.judgings.of(run, 1);

      if (!first?.judgedAt) {
        return 'unjudged';
      }
      if (!(await this.judgings.of(run, 2))) {
        await this.judgings.add(first.requeued(judgedBy, this.clock.now()));
      }

      return 'requested';
    });
  }
}
