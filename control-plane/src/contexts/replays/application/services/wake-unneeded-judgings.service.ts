import type { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { SideBySideJudgingRepository } from '@replays/domain/repositories/side-by-side-judging.repository';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

// Makes the waiting judgings that a stop left unneeded due now, so that their judges are cancelled before a runner takes them. Without it, the next look at each does the same.
export class WakeUnneededJudgings {
  constructor(
    private readonly replays: Pick<ReplayRepository, 'find' | 'ofSearch'>,
    private readonly searches: Pick<SearchRepository, 'find'>,
    private readonly judgings: Pick<
      ChangeJudgingRepository,
      'pendingOf' | 'save'
    >,
    private readonly comparisons: Pick<
      SideBySideJudgingRepository,
      'of' | 'save'
    >,
    private readonly needs: Pick<JudgingsNeeded, 'needed' | 'comparisonNeeded'>,
    private readonly clock: ClockPort,
  ) {}

  async ofReplay(id: ReplayId): Promise<void> {
    const replay = await this.replays.find(id);

    await this.wake(replay ? [replay] : []);
  }

  async ofSearch(id: SearchId): Promise<void> {
    if ((await this.searches.find(id))?.wantedNoMore) {
      const replays = await this.replays.ofSearch(id);

      await this.wake(replays);
      await this.wakeComparisons(replays);
    }
  }

  private async wake(replays: readonly Replay[]): Promise<void> {
    const now = this.clock.now();

    for (const judging of await this.judgings.pendingOf(
      replays.flatMap((each) => each.awaitedJudgings),
    )) {
      const round = judging.awaitedRound(now);
      const woken = round ? judging.wake(round, now) : judging;

      if (
        woken === judging ||
        (await this.needs.needed(judging.runId, judging.attempt))
      ) {
        continue;
      }

      try {
        await this.judgings.save(woken);
      } catch (error) {
        // Somebody looks at it just now.
        if (!(error instanceof ChangeJudgingVersionConflictError)) {
          throw error;
        }
      }
    }
  }

  private async wakeComparisons(replays: readonly Replay[]): Promise<void> {
    const now = this.clock.now();

    for (const { runId, otherRunId } of replays.flatMap(
      (each) => each.awaitedComparisons,
    )) {
      const judging = await this.comparisons.of(runId, otherRunId);
      const round = judging?.awaitedRound(now);
      const woken = round ? judging?.wake(round, now) : judging;

      if (
        !woken ||
        woken === judging ||
        (await this.needs.comparisonNeeded(runId))
      ) {
        continue;
      }

      try {
        await this.comparisons.save(woken);
      } catch (error) {
        // Somebody looks at it just now.
        if (!(error instanceof SideBySideJudgingVersionConflictError)) {
          throw error;
        }
      }
    }
  }
}
