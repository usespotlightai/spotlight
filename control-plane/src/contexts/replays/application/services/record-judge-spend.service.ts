import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import type { SettledSession } from '@replays/application/ports/session-outcomes';
import type {
  JudgeProposalRepository,
  JudgeProposalSpendRepository,
} from '@replays/domain/repositories/judge-proposal.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import {
  isProposalAttempt,
  OWN_WORK_ATTEMPT,
} from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface JudgeSessionSpent extends SettledSession {
  readonly amount: number;
  readonly currency: string;
}

// Counts what judging a search's replay runs, or the own work of first runs people sent back that its calibration read, cost against the search, what marking a judge proposal's claims cost against the proposal, and what judging a replay outside a search, a calibration or a check's, cost against that replay, so that its ceiling and its line's month see each once.
export class RecordJudgeSpend {
  constructor(
    private readonly changeJudge: ChangeJudgePort,
    private readonly pairJudge: PairJudgePort,
    private readonly replays: ReplayRepository,
    private readonly spends: SearchJudgeSpendRepository,
    private readonly clock: ClockPort,
    private readonly proposals: JudgeProposalRepository,
    private readonly proposalSpends: JudgeProposalSpendRepository,
    private readonly replaySpends: ReplayJudgeSpendRepository,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'newestOf'>,
  ) {}

  async spent(session: JudgeSessionSpent): Promise<void> {
    const round = this.changeJudge.roundOf(session);

    if (round && isProposalAttempt(round.judging)) {
      await this.proposalSpent(session, round.runId);
      return;
    }

    const run = round?.runId ?? this.pairJudge.roundOf(session)?.runId;
    const replay =
      round?.judging === OWN_WORK_ATTEMPT
        ? await this.replayJudgingOwnWork(round.runId)
        : run && (await this.replays.ranAs(run));

    if (!replay) {
      return;
    }

    const spent = {
      workspaceId: WorkspaceId.of(session.workspaceId),
      purpose: session.purpose,
      key: session.key,
      spent: Money.of(session.amount, session.currency),
      at: this.clock.now(),
    };

    if (replay.searchId) {
      await this.spends.record({ ...spent, searchId: replay.searchId });
    } else if (replay.spendsOwnCeiling) {
      await this.replaySpends.record({
        ...spent,
        replayId: replay.id,
        lineId: replay.station.lineId,
        stationId: replay.station.stationId,
      });
    }
  }

  // Judging the work a first run people sent back submitted counts against the calibration that asked for it.
  private async replayJudgingOwnWork(run: RunId) {
    const judgment = await this.ownWork.newestOf(run);

    return judgment ? this.replays.find(judgment.replayId) : null;
  }

  private async proposalSpent(
    session: JudgeSessionSpent,
    run: RunId,
  ): Promise<void> {
    const proposal = await this.proposals.marking(run);

    if (!proposal) {
      return;
    }

    await this.proposalSpends.record({
      workspaceId: WorkspaceId.of(session.workspaceId),
      purpose: session.purpose,
      key: session.key,
      proposalId: proposal.id,
      spent: Money.of(session.amount, session.currency),
      at: this.clock.now(),
    });
  }
}
