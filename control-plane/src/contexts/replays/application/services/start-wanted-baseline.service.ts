import type { JudgesPort } from '@replays/application/ports/judges.port';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { needsBaseline } from '@replays/domain/services/baseline';
import { judgeIfSet } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StartWantedBaseline {
  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly judges: JudgesPort,
  ) {}

  requested(event: ReplayBaselineRequested): Promise<void> {
    return this.transaction.inTransaction(async () => {
      if (await this.replays.find(event.baselineId)) {
        return;
      }

      const set = await this.sets.locked(event.setId);
      const candidate = await this.candidates.find(event.candidateId);

      if (!candidate) {
        return;
      }

      if (
        !set ||
        set.isAtGoneStation ||
        !needsBaseline(
          set,
          await this.replays.ofSet(set.id),
          candidate.scoringHash,
          event.repeats,
        )
      ) {
        await this.candidates.save(candidate.delete());
        return;
      }

      // Held judging holds the start rather than failing it: it starts once the team's judge is set again.
      const judge = judgeIfSet(await this.judges.of(set.station.teamId));

      if (!judge) {
        return;
      }

      await this.replays.add(
        Replay.start({
          judge,
          id: event.baselineId,
          set: set.snapshot,
          candidate: candidate.asReplayed,
          baseline: true,
          ceiling: event.ceiling,
          repeats: event.baselineRepeats,
          firstTasks: event.firstTasks,
          ...(event.unpricedRate ? { unpricedRate: event.unpricedRate } : {}),
          ...(event.judgingPart ? { judgingPart: event.judgingPart } : {}),
          at: this.clock.now(),
          by: ChangeActor.spotlight(set.workspaceId),
        }),
      );
    });
  }
}
