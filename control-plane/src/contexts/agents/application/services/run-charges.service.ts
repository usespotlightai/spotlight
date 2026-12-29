import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import { AgentSpendVersionConflictError } from '@agents/domain/exceptions/agent-spend-version-conflict.error';
import type {
  AgentSpendRepository,
  OpenCharge,
} from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import type { RunPrice } from '@agents/domain/value-objects/run-price.vo';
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

  /** Before another run of the wake-up starts, in the same transaction. */
  async overtake(wakeUp: WakeUpId, overtaken: RunId, by: RunId): Promise<void> {
    const run = firstOf(await this.runs.of([overtaken]));

    await this.change(wakeUp.value, (spend) =>
      spend.overtake(
        { wakeUp: wakeUp.value, run: overtaken.value, by: by.value },
        // One that Runs does not know was never enqueued.
        run?.started ?? false,
      ),
    );
  }

  /** The price of a run is known, or known to be unknown. */
  async settle(runId: RunId, price: RunPrice): Promise<void> {
    const wakeUp = await this.wakeUps.ofRun(runId);
    const { began } = await this.lifeOf(runId);

    if (began) {
      await this.change(wakeUp?.id.value ?? runId.value, (spend, at) =>
        spend.settle(
          spend.chargeOf(wakeUp?.id.value ?? runId.value, runId.value),
          price,
          at,
        ),
      );
    } else if (!wakeUp || wakeUp.isClosed) {
      // Work may still start the wake-up again with another run while it is open.
      await this.release(wakeUp?.id.value ?? runId.value, runId);
    }
  }

  /** The wake-up is over. The price of its run comes with its usage, unless none ever began. */
  async close(id: WakeUpId): Promise<void> {
    const wakeUp = await this.wakeUps.withId(id);

    if (wakeUp?.isClosed && (await this.neverBegan(wakeUp.runId))) {
      await this.release(id.value, wakeUp.runId);
    }
  }

  /** Looks after a reservation whose price did not come. A run that still waits or works keeps it. */
  async settleForgotten({ key, at }: OpenCharge): Promise<void> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(key));

    if (wakeUp && !wakeUp.isClosed) {
      return;
    }

    const runId = wakeUp ? wakeUp.runId : RunId.of(key);

    if (await this.neverBegan(runId)) {
      await this.release(key, runId);
      return;
    }

    const life = runId && (await this.lifeOf(runId));

    if (life?.hasEnded) {
      const endedAt = life.endedAt ?? wakeUp?.closedAt ?? at;

      await this.change(key, (spend, now) =>
        spend.giveUpOnPrice(key, endedAt, now),
      );
    }
  }

  // None at all, or one that ended before a runner started it.
  private async neverBegan(runId: RunId | null): Promise<boolean> {
    if (!runId) {
      return true;
    }

    const { began, hasEnded } = await this.lifeOf(runId);

    return hasEnded && !began;
  }

  // One that Spotlight no longer knows counts as begun and ended, so that its cost is never missed.
  private async lifeOf(runId: RunId): Promise<{
    readonly began: boolean;
    readonly hasEnded: boolean;
    readonly endedAt: Date | null;
  }> {
    const run = firstOf(await this.runs.of([runId]));

    return {
      began: run?.started ?? true,
      hasEnded: run?.ended ?? true,
      endedAt: run?.endedAt ?? null,
    };
  }

  private release(key: string, runId: RunId | null): Promise<void> {
    return this.change(key, (spend, at) =>
      spend.release(runId ? spend.chargeOf(key, runId.value) : key, at),
    );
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
