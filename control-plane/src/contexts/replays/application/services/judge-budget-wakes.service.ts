import type { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import type { JudgeBudgetWaitRepository } from '@replays/domain/repositories/judge-budget-wait.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

// A changed line may have raised its monthly search ceiling: each station whose judging waits on it is looked at again, and a deleted line's waits go with it.
export class JudgeBudgetWakes {
  constructor(
    private readonly waits: Pick<
      JudgeBudgetWaitRepository,
      'atLine' | 'clearAtStation' | 'clearAtLine'
    >,
    private readonly sets: Pick<ReplaySetRepository, 'ofStation'>,
    private readonly judges: Pick<JudgeProposals, 'lookedAgain'>,
  ) {}

  async lineChanged(lineId: LineId, deleted: boolean): Promise<void> {
    if (deleted) {
      await this.waits.clearAtLine(lineId);
      return;
    }

    for (const wait of await this.waits.atLine(lineId)) {
      const set = await this.sets.ofStation(wait.station.stationId);

      if (set && !set.isAtGoneStation) {
        await this.judges.lookedAgain(set);
      } else {
        await this.waits.clearAtStation(wait.station.stationId);
      }
    }
  }
}
