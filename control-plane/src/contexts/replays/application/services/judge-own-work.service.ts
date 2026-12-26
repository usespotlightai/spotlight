import type { ChangeReviewPort } from '@replays/application/ports/change-review.port';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import {
  OwnWorkJudgment,
  ownWorkToAsk,
} from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { readsCalibration } from '@replays/domain/services/replay-calibration';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import type { Unjudged } from '@replays/domain/value-objects/entry-judging.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { OWN_WORK_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

/**
 * A calibration asks its judge about the work each first run people sent back submitted, as they received it, while its
 * replays run: whether the judge fails what was sent back is read on that work, not on a replay that cannot meet a
 * conflict the base made later or repeats an omission only by chance (R11-P3-18). The station's check on that work is
 * read with it, so a calibration scores it as it scores a replay, not on the run's own note alone (R11-P3-50).
 */
export class JudgeOwnWork {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly sets: ReplaySetRepository,
    private readonly uncorrected: Pick<UncorrectedRuns, 'among'>,
    private readonly judgments: OwnWorkJudgmentRepository,
    private readonly changeJudgings: ChangeJudgingRepository,
    private readonly changes: Pick<
      ChangeReviewPort,
      'stacksOf' | 'wantStacksOf'
    >,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async replayStarted(replayId: ReplayId): Promise<void> {
    const replay = await this.replays.find(replayId);
    const candidate =
      replay && (await this.candidates.find(replay.candidateId));
    const set = replay && (await this.sets.find(replay.setId));

    if (!replay || !candidate || !set || !readsCalibration(replay, candidate)) {
      return;
    }

    const { sentBack } = await this.uncorrected.among(replay.originals);
    const toAsk = ownWorkToAsk(
      replay.originals,
      replay.outcome().entries,
      sentBack,
      await this.judgments.ofReplays([replay.id]),
    );
    // One read at a time: the event may deliver inside a transaction, whose one client cannot run queries side by side.
    const checks = new Map<string, ChangeChecks>();

    // A stack superseded before anyone saw it stays held, so its check never runs: the calibration is about to look at it (R11-P1-88). A draft that fails leaves the work unchecked for now, not the others unjudged. Work with no other run's change to compare with is never scored, so its stacks are not drafted for it.
    for (const { original } of toAsk) {
      const reference = set.referenceOf(original);

      if (!reference || reference.isOwnWorkOf(original)) {
        continue;
      }

      try {
        await this.changes.wantStacksOf(original);
      } catch (error) {
        this.logger.warn(
          { runId: original.value, error },
          'A held change stack of work a calibration judges could not be drafted. Its check waits until someone opens it.',
        );
      }
    }

    for (const { original } of toAsk) {
      checks.set(
        original.value,
        ChangeChecks.of(await this.changes.stacksOf(original)),
      );
    }
    const now = this.clock.now();

    await this.transaction.inTransaction(async () => {
      for (const { original, taskId } of toAsk) {
        for (const earlier of await this.judgments.pendingOf(original)) {
          await this.judgments.save(earlier.superseded());
        }

        const judgment = OwnWorkJudgment.requested({
          replayId: replay.id,
          workspaceId: replay.workspaceId,
          original,
          taskId,
          reference: set.referenceOf(original) ?? null,
          checks: checks.get(original.value) ?? null,
          at: now,
        });

        await this.judgments.add(judgment);

        const { reference } = judgment;

        if (!reference) {
          continue;
        }

        const earlier = await this.changeJudgings.of(
          original,
          OWN_WORK_ATTEMPT,
        );

        if (earlier) {
          await this.changeJudgings.save(earlier.delete());
        }
        await this.changeJudgings.add(
          ChangeJudging.ownWork({
            runId: original,
            workspaceId: replay.workspaceId,
            teamId: candidate.teamId,
            criteria: candidate.judge,
            reference: reference.run,
            referenceStacks: reference.stacks,
            judgedBy: replay.judgedBy,
            now,
          }),
        );
      }
    });
  }

  judged(run: RunId, verdict: JudgeVerdict): Promise<void> {
    return this.settling(run, (judgment, checks) =>
      judgment.judged(verdict, checks),
    );
  }

  failed(run: RunId, why: Unjudged): Promise<void> {
    return this.settling(run, (judgment, checks) =>
      judgment.failed(why, checks),
    );
  }

  // The judging answers the newest judgment asked of the work; an older one was superseded when it was asked.
  private async settling(
    run: RunId,
    settle: (
      judgment: OwnWorkJudgment,
      checks: ChangeChecks,
    ) => OwnWorkJudgment,
  ): Promise<void> {
    // Read again as the verdict comes back: a check still running when the judge was asked may have ended since.
    const checks = ChangeChecks.of(await this.changes.stacksOf(run));

    await this.transaction.inTransaction(async () => {
      const judgment = firstOf(await this.judgments.pendingOf(run));
      const settled = judgment && settle(judgment, checks);

      if (judgment && settled && settled !== judgment) {
        await this.judgments.save(settled);
      }
    });
  }

  // The station's check on a run's work moved on: each judgment asked of that work reads it again, so a check that ends after the verdict came back still scores the work.
  async changeReviewed(runId: string): Promise<void> {
    const run = RunId.of(runId);

    if ((await this.judgments.ofOriginal(run)).length === 0) {
      return;
    }

    const checks = ChangeChecks.of(await this.changes.stacksOf(run));

    await this.transaction.inTransaction(async () => {
      for (const judgment of await this.judgments.ofOriginal(run)) {
        const rechecked = judgment.rechecked(checks);

        if (rechecked !== judgment) {
          await this.judgments.save(rechecked);
        }
      }
    });
  }

  // A deleted replay's judgments go with it; a verdict that comes back later finds none to settle.
  async replayDeleted(replayId: ReplayId): Promise<void> {
    await this.transaction.inTransaction(async () => {
      for (const judgment of await this.judgments.ofReplays([replayId])) {
        await this.judgments.save(judgment.delete());
      }
    });
  }
}
