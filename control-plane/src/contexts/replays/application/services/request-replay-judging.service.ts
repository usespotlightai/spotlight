import type { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import type { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { judgingRequestOf } from '@replays/domain/services/judging-request';
import { JUDGED_BEFORE_TEAM_JUDGES } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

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
    const claim = replay?.claimMarking ?? null;
    const ordered = judging.judged
      ? await this.judgings.request({
          run: event.run,
          workspaceId: event.workspaceId,
          teamId: judging.teamId,
          criteria: judging.criteria,
          reference: judging.reference,
          judgedBy: replay?.judgedBy ?? JUDGED_BEFORE_TEAM_JUDGES,
          claim: claim && nonEmpty(claim.text) ? claim : null,
        })
      : judging.failure;

    if (ordered === 'requested') {
      return;
    }

    await this.transaction.inTransaction(async () => {
      // Heard again after its candidate or reference is gone: the sessions asked for then still answer.
      if (await this.judgings.wasRequested(event.run)) {
        return;
      }

      const replay = await this.replays.find(event.replayId);
      const failed = replay?.recordJudgingNotAsked(
        event.run,
        ordered,
        this.clock.now(),
      );

      if (replay && failed && failed !== replay) {
        await this.replays.save(failed);
      }
    });
  }
}
