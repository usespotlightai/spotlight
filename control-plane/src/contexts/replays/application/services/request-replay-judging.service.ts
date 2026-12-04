import type { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import type { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { judgingRequestOf } from '@replays/domain/services/judging-request';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class RequestReplayJudging {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly sets: ReplaySetRepository,
    private readonly judgings: RequestChangeJudging,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async requested(event: ReplayJudgingRequested): Promise<void> {
    const replay = await this.replays.find(event.replayId);
    const set = replay && (await this.sets.find(replay.setId));
    const judging = judgingRequestOf(
      await this.candidates.find(event.candidateId),
      set?.referenceOf(event.original),
    );
    const ordered = judging.judged
      ? await this.judgings.request({
          run: event.run,
          workspaceId: event.workspaceId,
          teamId: judging.teamId,
          criteria: judging.criteria,
          reference: judging.reference,
        })
      : judging.failure;

    const claim = replay?.patternClaim ?? null;

    if (ordered === 'requested') {
      if (judging.judged && nonEmpty(claim)) {
        await this.judgings.requestClaim({
          run: event.run,
          workspaceId: event.workspaceId,
          teamId: judging.teamId,
          reference: judging.reference,
          claim,
        });
      }
      return;
    }

    await this.transaction.inTransaction(async () => {
      const replay = await this.replays.find(event.replayId);
      const failed = replay?.recordJudgingFailure(
        event.run,
        ordered,
        this.clock.now(),
        ChangeActor.spotlight(replay.workspaceId),
      );

      if (replay && failed && failed !== replay) {
        await this.replays.save(failed);
      }
    });
  }
}
