import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import type { SettledSession } from '@replays/application/ports/session-outcomes';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface JudgeSessionSpent extends SettledSession {
  readonly amount: number;
  readonly currency: string;
}

// Counts what judging a search's replay runs cost against the search, so that its line's month sees it.
export class RecordJudgeSpend {
  constructor(
    private readonly changeJudge: ChangeJudgePort,
    private readonly pairJudge: PairJudgePort,
    private readonly replays: ReplayRepository,
    private readonly spends: SearchJudgeSpendRepository,
    private readonly clock: ClockPort,
  ) {}

  async spent(session: JudgeSessionSpent): Promise<void> {
    const run =
      this.changeJudge.roundOf(session)?.runId ??
      this.pairJudge.roundOf(session)?.runId;
    const replay = run && (await this.replays.ranAs(run));
    const searchId = replay?.searchId;

    if (!searchId) {
      return;
    }

    await this.spends.record({
      workspaceId: WorkspaceId.of(session.workspaceId),
      purpose: session.purpose,
      key: session.key,
      searchId,
      spent: Money.of(session.amount, session.currency),
      at: this.clock.now(),
    });
  }
}
