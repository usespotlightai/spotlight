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

/** Lets the wake-ups of an agent go one at a time, in the order of WakeUpAdmission, as long as there is room under its ceiling. */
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
        await this.turn(
          waiting,
          (one, at) => one.admit(at),
          (one, at) => this.mayGo(one, at),
        );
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

  // Looks at the room anew each time, also when an earlier look reserved something and the wake-up did not go then.
  private async reserve(
    agentId: AgentId,
    waiting: WakeUp,
  ): Promise<'yes' | 'not-yet' | 'no' | 'gone'> {
    const agent = await this.agents.locked(agentId);

    if (!agent) {
      return 'gone';
    }

    if (!waiting.isCharged) {
      return 'yes';
    }

    const key = waiting.id.value;
    const held = await this.spends.holding(key);

    // Another server let it go with that reservation. The turn sees it.
    if (held && !(await this.stillWaits(waiting))) {
      return 'yes';
    }

    const now = this.clock.now();
    const month = SpendingMonth.at(now);

    if (held && !held.month.equals(month)) {
      await this.spends.save(held.release(key, now));
    }

    const before =
      (await this.spends.of(agent.id, month)) ??
      AgentSpend.start({
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        teamId: agent.teamId,
        month,
      });
    // Another one that waits may hold what it needs, and nothing else would give that back.
    const spend =
      WakeUpAdmission.room(waiting, before, agent) === 'not-yet'
        ? await this.withoutOthersWaiting(waiting, before, now)
        : before;
    const room = WakeUpAdmission.room(waiting, spend, agent);
    const next =
      room === 'yes'
        ? spend.reserve(key, now)
        : spend.release(key, now).weigh(agent, now);

    if (next !== before) {
      await this.spends.save(next);
    }

    return room;
  }

  // One that still waits reserves anew when its turn comes.
  private async withoutOthersWaiting(
    waiting: WakeUp,
    spend: AgentSpend,
    at: Date,
  ): Promise<AgentSpend> {
    const agentId = waiting.agent.id;

    await this.wakeUps.lockOf(agentId);

    return (await this.wakeUps.waitingOf(agentId))
      .filter((each) => !each.id.equals(waiting.id))
      .reduce((left, each) => left.release(each.id.value, at), spend);
  }

  // Until the transaction ends, nobody lets it go.
  private async stillWaits(waiting: WakeUp): Promise<boolean> {
    await this.wakeUps.lockOf(waiting.agent.id);

    return (await this.wakeUps.withId(waiting.id))?.state === 'waiting';
  }

  private async mayGo(waiting: WakeUp, at: Date): Promise<boolean> {
    const agent = await this.agents.withId(waiting.agent.id);
    const spend = await this.spends.of(waiting.agent.id, SpendingMonth.at(at));

    return agent !== null && WakeUpAdmission.mayGo(waiting, spend, agent);
  }

  // Judged: as it was when it was looked at. When that changed, its room did, or another one goes next, it looks again.
  private async turn(
    judged: WakeUp,
    turn: (waiting: WakeUp, at: Date) => WakeUp,
    stillMay: (waiting: WakeUp, at: Date) => Promise<boolean> = async () =>
      true,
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

      const now = this.clock.now();

      if (!(await stillMay(waiting, now))) {
        return true;
      }

      await this.wakeUps.save(turn(waiting, now));

      return false;
    });

    if (changed) {
      await this.next(agentId);
    }
  }
}
