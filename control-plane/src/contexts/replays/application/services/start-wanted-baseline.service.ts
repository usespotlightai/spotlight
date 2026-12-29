import type { JudgesPort } from '@replays/application/ports/judges.port';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { needsBaseline } from '@replays/domain/services/baseline';
import { judgeIfSet } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StartWantedBaseline {
  constructor(
    private readonly checks: Pick<ReplayCheckRepository, 'ofReplay' | 'locked'>,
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

      const wanted = await this.stillWanted(event);
      const set = await this.sets.locked(event.setId);
      const candidate = await this.candidates.find(event.candidateId);

      if (!candidate) {
        return;
      }

      if (
        !wanted ||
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

      // Held judging skips the start rather than failing the event. Nothing asks for it again, so nothing would use its config either.
      const judge = judgeIfSet(await this.judges.of(set.station.teamId));

      if (!judge) {
        await this.candidates.save(candidate.delete());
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

  // A replay that no check started wants its baseline as it is. That of a check does only while the check still needs one, as the event can be heard late, or again; EnsureCheckBaselines starts one for any other check left without. The check stays locked, so whatever ends it, a stop or a later check, comes either before the baseline exists, and none starts, or after.
  private async stillWanted(event: ReplayBaselineRequested): Promise<boolean> {
    const asking = await this.checks.ofReplay(event.setId, event.replayId);

    if (!asking) {
      return true;
    }

    const check = await this.checks.locked(asking.id);
    const replay = await this.replays.find(event.replayId);

    return check && replay
      ? check.stillNeedsBaseline(replay, await this.replays.ofSet(event.setId))
      : false;
  }
}
