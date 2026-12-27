import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { WakeUpAdmission } from '@agents/domain/services/wake-up-admission';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Lets the wake-ups of an agent go one at a time, oldest first, as long as there is room under its ceiling. */
export class AdmitWakeUps {
  constructor(
    private readonly agents: AgentRepository,
    private readonly spends: AgentSpendRepository,
    private readonly wakeUps: WakeUpRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  /** Changes nothing when none waits or one is in flight, so it can run again at any time. */
  async next(agentId: AgentId): Promise<void> {
    if (await this.wakeUps.inFlightOf(agentId)) {
      return;
    }

    const waiting = WakeUpAdmission.nextOf(
      await this.wakeUps.waitingOf(agentId),
    );
    const agent = waiting && (await this.agents.withId(agentId));

    if (!agent) {
      return;
    }

    // The pause is read before anything is reserved.
    const refusal = WakeUpAdmission.refusal(
      agent.paused ? 'paused' : null,
      waiting.isAnswer,
    );

    if (refusal) {
      await this.turn(waiting, (one, at) => one.refuse(refusal, at));
      return;
    }

    const room = await this.transaction.inTransaction(() =>
      this.reserve(agentId, waiting),
    );

    switch (room) {
      case 'yes':
        await this.turn(waiting, (one, at) => one.admit(at));
        return;
      case 'no':
        await this.turn(waiting, (one, at) => one.refuse('at-ceiling', at));
        return;
      case 'gone':
        return;
      case 'not-yet':
        // The price of the run in flight brings it here again.
        return;
    }
  }

  private async reserve(
    agentId: AgentId,
    waiting: WakeUp,
  ): Promise<'yes' | 'not-yet' | 'no' | 'gone'> {
    const agent = await this.agents.locked(agentId);

    if (!agent) {
      return 'gone';
    }

    if (!waiting.isCharged || (await this.spends.holding(waiting.id.value))) {
      return 'yes';
    }

    const now = this.clock.now();
    const month = SpendingMonth.at(now);
    const spend =
      (await this.spends.of(agent.id, month)) ??
      AgentSpend.start({
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        teamId: agent.teamId,
        month,
      });
    const room = WakeUpAdmission.room(waiting, spend, agent);
    const next =
      room === 'yes'
        ? spend.reserve(waiting.id.value, now)
        : spend.weigh(agent, now);

    if (next !== spend) {
      await this.spends.save(next);
    }

    return room;
  }

  // Judged: as it was when it was looked at. When that changed, or another one goes next, it looks again.
  private async turn(
    judged: WakeUp,
    turn: (waiting: WakeUp, at: Date) => WakeUp,
  ): Promise<void> {
    const agentId = judged.agent.id;
    const changed = await this.transaction.inTransaction(async () => {
      await this.wakeUps.lockOf(agentId);

      const waiting = WakeUpAdmission.nextOf(
        await this.wakeUps.waitingOf(agentId),
      );

      if (!waiting || (await this.wakeUps.inFlightOf(agentId))) {
        return false;
      }

      if (!waiting.id.equals(judged.id) || waiting.version !== judged.version) {
        return true;
      }

      await this.wakeUps.save(turn(waiting, this.clock.now()));

      return false;
    });

    if (changed) {
      await this.next(agentId);
    }
  }
}
