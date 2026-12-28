import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const TRIES = 3;

/** Charges an agent for what it does by itself: first a reservation, then the price of the run. */
export class RunCharges implements AgentSpendingPort {
  constructor(
    private readonly agents: AgentRepository,
    private readonly spends: AgentSpendRepository,
    private readonly wakeUps: WakeUpRepository,
    private readonly runs: RunFactsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async charge({
    agentId,
    runId,
  }: {
    agentId: AgentId;
    runId: RunId;
  }): Promise<void> {
    await this.retrying(() =>
      this.transaction.inTransaction(() => this.reserve(agentId, runId)),
    );
  }

  private async reserve(agentId: AgentId, runId: RunId): Promise<void> {
    const agent = await this.agents.locked(agentId);

    if (!agent || (await this.spends.holding(runId.value))) {
      return;
    }

    const now = this.clock.now();
    const month = SpendingMonth.at(now);
    const spend =
      (await this.spends.of(agentId, month)) ??
      AgentSpend.start({
        agentId,
        workspaceId: agent.workspaceId,
        teamId: agent.teamId,
        month,
      });
    const charged = spend.reserve(runId.value, now);

    if (charged !== spend) {
      await this.spends.save(charged);
    }
  }

  /** The price of a run is known, or known to be unknown. */
  async settle(runId: RunId, price: RunPrice): Promise<void> {
    const wakeUp = await this.wakeUps.ofRun(runId);

    if (await this.began(runId)) {
      await this.price(wakeUp?.id.value ?? runId.value, price);
    } else if (!wakeUp || wakeUp.isClosed) {
      // Work may still start the wake-up again with another run while it is open.
      await this.release(wakeUp?.id.value ?? runId.value);
    }
  }

  /** The wake-up is over. The price of its run comes with its usage, unless none ever began. */
  async close(id: WakeUpId): Promise<void> {
    const wakeUp = await this.wakeUps.withId(id);

    if (wakeUp?.isClosed && !(await this.beganOf(wakeUp))) {
      await this.release(id.value);
    }
  }

  /** Settles a reservation whose price never came. */
  async settleForgotten(key: string): Promise<void> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(key));

    if (wakeUp) {
      if (!wakeUp.isClosed) {
        return;
      }

      return (await this.beganOf(wakeUp))
        ? this.price(key, RunPrice.unknown)
        : this.release(key);
    }

    const run = firstOf(await this.runs.of([RunId.of(key)]));

    if (run && !run.ended) {
      return;
    }

    return run && !run.started
      ? this.release(key)
      : this.price(key, RunPrice.unknown);
  }

  private async beganOf(wakeUp: WakeUp): Promise<boolean> {
    return wakeUp.runId !== null && (await this.began(wakeUp.runId));
  }

  // One that Spotlight no longer knows counts as begun, so that its cost is never missed.
  private async began(runId: RunId): Promise<boolean> {
    return firstOf(await this.runs.of([runId]))?.started ?? true;
  }

  private price(key: string, price: RunPrice): Promise<void> {
    return this.change(key, (spend, at) => spend.settle(key, price, at));
  }

  private release(key: string): Promise<void> {
    return this.change(key, (spend, at) => spend.release(key, at));
  }

  private change(
    key: string,
    change: (spend: AgentSpend, at: Date) => AgentSpend,
  ): Promise<void> {
    return this.retrying(async () => {
      const spend = await this.spends.holding(key);

      if (!spend) {
        return;
      }

      const now = this.clock.now();
      const changed = change(spend, now);
      const agent = spend.month.equals(SpendingMonth.at(now))
        ? await this.agents.withId(spend.agentId)
        : null;
      const weighed = agent ? changed.weigh(agent, now) : changed;

      if (weighed !== spend) {
        await this.spends.save(weighed);
      }
    });
  }

  private async retrying(work: () => Promise<void>): Promise<void> {
    for (let tried = 1; ; tried += 1) {
      try {
        await work();
        return;
      } catch (error) {
        if (
          !(error instanceof AgentSpendVersionConflictError) ||
          tried === TRIES
        ) {
          throw error;
        }
      }
    }
  }
}
