import type { QuestionRunsPort } from '@agents/application/ports/question-runs.port';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { QuestionTime } from '@agents/domain/services/question-time';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const AT_ONCE = 100;

const outcomeOf = (wakeUp: WakeUp): string =>
  wakeUp.onlyGivesViews ? 'Spotlight ended it' : 'people answer the question';

/** Ends the runs that take too long to answer a question of a task, or to say what they think of a request. People go on alone. */
export class LateQuestions {
  constructor(
    private readonly wakeUps: WakeUpRepository,
    private readonly facts: RunFactsPort,
    private readonly runs: RunsPort,
    private readonly questions: QuestionRunsPort,
    private readonly transaction: TransactionPort,
  ) {}

  async giveUp(now: Date): Promise<void> {
    const before = QuestionTime.hasLeftSince(now);
    const failed: { readonly wakeUp: WakeUp; readonly error: unknown }[] = [];
    let page = await this.wakeUps.inFlightSince(before, AT_ONCE, null);

    while (page.length > 0) {
      const asked = page.filter((each) => each.isLimitedInTime);
      const runs = await this.facts.of(
        asked.flatMap((each) => (each.runId ? [each.runId] : [])),
      );

      for (const wakeUp of asked) {
        await this.look(
          wakeUp,
          runs.find((each) => wakeUp.runId?.equals(each.runId) ?? false) ??
            null,
          now,
        ).catch((error: unknown) => {
          failed.push({ wakeUp, error });
        });
      }

      page = await this.wakeUps.inFlightSince(
        before,
        AT_ONCE,
        firstOf(page.slice(-1)) ?? null,
      );
    }

    if (failed.length > 0) {
      throw new AggregateError(
        failed.map((each) => each.error),
        `Could not end wake-ups that take too long to answer: ${failed.map((each) => each.wakeUp.id.value).join(', ')}`,
      );
    }
  }

  private async look(
    wakeUp: WakeUp,
    run: RunFacts | null,
    now: Date,
  ): Promise<void> {
    const { runId } = wakeUp;

    if (!runId) {
      if (QuestionTime.waitsTooLong(wakeUp, now)) {
        await this.end(wakeUp, async () => true, now);
      }

      return;
    }

    // One that ended, or that a person stopped, tells of its end by itself.
    if (!run || run.stopRequested) {
      return;
    }

    const since = run.spent.firstStartedAt;

    if (!since) {
      if (run.state === 'queued' && QuestionTime.waitsTooLong(wakeUp, now)) {
        await this.end(wakeUp, () => this.leftTheQueue(wakeUp, runId), now);
      }

      return;
    }

    if (
      (run.state === 'queued' || run.state === 'claimed') &&
      QuestionTime.isUpFor(since, now) &&
      (await this.questions.isStuck(
        wakeUp.agent.id,
        runId,
        wakeUp.causes.map(({ key }) => key),
      ))
    ) {
      await this.end(wakeUp, () => this.stopped(wakeUp, runId), now);
    }
  }

  // The wake-up goes too: its chat would give it another run. It closes after its run, so that a run that was faster
  // keeps its wake-up.
  private async end(
    wakeUp: WakeUp,
    letGo: () => Promise<boolean>,
    now: Date,
  ): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        if (await letGo()) {
          await this.wakeUps.save(wakeUp.cancel('took-too-long', now));
        }
      });
    } catch (error) {
      // Somebody else moved it meanwhile. The next look decides again.
      if (!(error instanceof WakeUpVersionConflictError)) {
        throw error;
      }
    }
  }

  // One that a runner takes at this moment goes on.
  private async leftTheQueue(wakeUp: WakeUp, runId: RunId): Promise<boolean> {
    const { outcome } = await this.runs.cancelIfQueued(
      runId,
      `No runner took it within ${QuestionTime.BEGINS_WITHIN_MINUTES} minutes, so ${outcomeOf(wakeUp)}.`,
    );

    return outcome === 'cancelled';
  }

  private async stopped(wakeUp: WakeUp, runId: RunId): Promise<boolean> {
    const { was } = await this.runs.cancel(
      runId,
      `It took longer than ${QuestionTime.WORKS_AT_MOST_MINUTES} minutes, so ${outcomeOf(wakeUp)}.`,
    );

    return was === 'queued' || was === 'claimed';
  }
}
