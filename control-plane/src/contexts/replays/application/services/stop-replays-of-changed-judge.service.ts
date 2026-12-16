import type { JudgesPort } from '@replays/application/ports/judges.port';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/**
 * The team set another judge: a replay judged by the one before can only end its judgings judge-changed, so it stops
 * rather than spend on runs nothing will judge. Judging merely held, with no judge set, waits for the judge instead.
 */
export class StopReplaysOfChangedJudge {
  constructor(
    private readonly replays: Pick<
      ReplayRepository,
      'inProgressOfTeam' | 'find' | 'save'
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

    for (const replay of await this.replays.inProgressOfTeam(teamId)) {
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
