import type { RunCharges } from '@agents/application/services/run-charges.service';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const EVERY_MS = 60_000;

const HOUR_MS = 60 * 60_000;

const LAPSES_AFTER_MS = 2 * HOUR_MS;

const SETTLES_AFTER_MS = 3 * HOUR_MS;

const AT_ONCE = 100;

/** Ends what nobody else ends: wake-ups without a run, reservations without a price, and ceilings of past months. */
export class AgentsUpkeep implements PendingJobsPort {
  readonly name = 'Upkeep of agents';

  #lookedAt = 0;

  constructor(
    private readonly wakeUps: WakeUpRepository,
    private readonly spends: AgentSpendRepository,
    private readonly charges: RunCharges,
    private readonly runs: RunFactsPort,
    private readonly clock: ClockPort,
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
  }

  private async lapse(now: Date): Promise<void> {
    const quiet = await this.wakeUps.inFlightSince(
      new Date(now.getTime() - LAPSES_AFTER_MS),
      AT_ONCE,
    );
    const runs = await this.runs.of(
      quiet.flatMap((each) => (each.runId ? [each.runId] : [])),
    );

    for (const wakeUp of quiet) {
      const run = runs.find(
        (each) => wakeUp.runId?.equals(each.runId) ?? false,
      );

      if (run?.ended ?? true) {
        await this.wakeUps.save(wakeUp.lapse(now));
      }
    }
  }

  private async settle(now: Date): Promise<void> {
    const forgotten = await this.spends.reservedBefore(
      new Date(now.getTime() - SETTLES_AFTER_MS),
      AT_ONCE,
    );

    for (const key of forgotten) {
      await this.charges.settleForgotten(key);
    }
  }

  private async turnMonth(now: Date): Promise<void> {
    const past = await this.spends.stoppedBefore(
      SpendingMonth.at(now),
      AT_ONCE,
    );

    for (const spend of past) {
      await this.spends.save(spend.lift(now));
    }
  }
}
