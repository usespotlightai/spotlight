import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { LateQuestions } from '@agents/application/services/late-questions.service';
import type { RunCharges } from '@agents/application/services/run-charges.service';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { firstOf } from '@shared-kernel/domain/item-at';

const EVERY_MS = 60_000;

const HOUR_MS = 60 * 60_000;

const LAPSES_AFTER_MS = 2 * HOUR_MS;

const AT_ONCE = 100;

/** Ends what nobody else ends: wake-ups without a run, reservations without a price, ceilings of past months, a rest without a reason, and late answers. */
export class AgentsUpkeep implements PendingJobsPort {
  readonly name = 'Upkeep of agents';

  #lookedAt = 0;

  constructor(
    private readonly wakeUps: WakeUpRepository,
    private readonly spends: AgentSpendRepository,
    private readonly ceiling: AgentCeiling,
    private readonly charges: RunCharges,
    private readonly runs: RunFactsPort,
    private readonly clock: ClockPort,
    private readonly questions: LateQuestions,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (now.getTime() - this.#lookedAt < EVERY_MS) {
      return;
    }

    this.#lookedAt = now.getTime();
    await this.lapse(now);
    await this.settle(now);
    await this.turnMonth(now);
    await this.endStaleRests(now);
    await this.questions.giveUp(now);
  }

  private async lapse(now: Date): Promise<void> {
    const before = new Date(now.getTime() - LAPSES_AFTER_MS);
    let page = await this.wakeUps.inFlightSince(before, AT_ONCE, null);

    while (page.length > 0) {
      const runs = await this.runs.of(
        page.flatMap((each) => (each.runId ? [each.runId] : [])),
      );

      for (const wakeUp of page) {
        const run = runs.find(
          (each) => wakeUp.runId?.equals(each.runId) ?? false,
        );

        if (run?.ended ?? true) {
          // A run that Spotlight no longer knows counts as begun.
          const began = run?.started ?? wakeUp.runId !== null;

          await this.unlessChanged(
            this.wakeUps.save(wakeUp.lapse({ began, at: now })),
          );
        }
      }

      page = await this.wakeUps.inFlightSince(
        before,
        AT_ONCE,
        firstOf(page.slice(-1)) ?? null,
      );
    }
  }

  private async settle(now: Date): Promise<void> {
    // No run ends before its reservation, so the others are not due yet either.
    const before = new Date(now.getTime() - AgentSpend.PRICE_COMES_WITHIN_MS);
    let page = await this.spends.reservedBefore(before, AT_ONCE, null);

    while (page.length > 0) {
      for (const open of page) {
        await this.unlessChanged(this.charges.settleForgotten(open));
      }

      page = await this.spends.reservedBefore(
        before,
        AT_ONCE,
        firstOf(page.slice(-1)) ?? null,
      );
    }
  }

  private async turnMonth(now: Date): Promise<void> {
    const past = await this.spends.heldBefore(SpendingMonth.at(now), AT_ONCE);

    for (const spend of past) {
      await this.unlessChanged(this.spends.save(spend.lift(now)));
    }
  }

  // A server of an older release does not end a rest when somebody raises the ceiling.
  private async endStaleRests(now: Date): Promise<void> {
    const month = SpendingMonth.at(now);
    let page = await this.spends.restingIn(month, AT_ONCE, null);

    while (page.length > 0) {
      for (const agentId of page) {
        await this.unlessChanged(this.ceiling.weigh(agentId));
      }

      page = await this.spends.restingIn(
        month,
        AT_ONCE,
        firstOf(page.slice(-1)) ?? null,
      );
    }
  }

  // Somebody else moved it meanwhile. The next look decides again.
  private async unlessChanged(work: Promise<void>): Promise<void> {
    try {
      await work;
    } catch (error) {
      if (
        !(error instanceof WakeUpVersionConflictError) &&
        !(error instanceof AgentSpendVersionConflictError)
      ) {
        throw error;
      }
    }
  }
}
