import type { JudgesPort } from '@replays/application/ports/judges.port';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/**
 * The team set another judge: a replay judged by the one before can only end its judgings judge-changed, so it stops
 * rather than spend on runs nothing will judge, a paused calibration included, and a search whose seed it judged ends. Judging merely held, with no
 * judge set, waits for the judge instead.
 */
export class StopReplaysOfChangedJudge {
  constructor(
    private readonly replays: Pick<
      ReplayRepository,
      'inProgressOfTeam' | 'paused' | 'find' | 'save'
    >,
    private readonly searches: Pick<
      SearchRepository,
      'activeOfTeam' | 'waiting' | 'locked' | 'save'
    >,
    private readonly judges: JudgesPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async judgeChanged(teamId: TeamId): Promise<void> {
    const reading = await this.judges.of(teamId);

    if (reading.status !== 'set') {
      return;
    }

    const judge = reading.judge.identity;

    // A search ranks every candidate against its seed: one the old judge scored ranks nothing the new one judges.
    const waiting = (await this.searches.waiting()).filter(
      (each) => each.isActive && each.teamId.equals(teamId),
    );

    for (const search of [
      ...(await this.searches.activeOfTeam(teamId)),
      ...waiting,
    ]) {
      const seed = await this.replays.find(search.seed.replay.replayId);

      if (seed && seed.judgedBy !== judge) {
        await this.transaction.inTransaction(async () => {
          const locked = await this.searches.locked(search.id);

          if (locked?.isActive) {
            await this.searches.save(locked.judgeChanged(this.clock.now()));
          }
        });
      }
    }

    // A calibration paused at its ceiling ends too: resumed, it would mix the two judges' verdicts.
    const paused = (await this.replays.paused()).filter((each) =>
      each.teamId.equals(teamId),
    );

    for (const replay of [
      ...(await this.replays.inProgressOfTeam(teamId)),
      ...paused,
    ]) {
      if (!replay.isStoppable || replay.judgedBy === judge) {
        continue;
      }

      await reviseReplay(
        this.replays,
        this.transaction,
        this.clock,
        () => this.replays.find(replay.id),
        (found) =>
          found.isStoppable && found.judgedBy !== judge
            ? found.stop(
                this.clock.now(),
                ChangeActor.spotlight(found.workspaceId),
                'judge-changed',
              )
            : found,
      );
    }
  }
}
