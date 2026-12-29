import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import {
  type NextWakeUp,
  WakeUpAdmission,
} from '@agents/domain/services/wake-up-admission';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { WakeUpLane } from '@agents/domain/value-objects/wake-up-lane';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Lets the wake-ups of an agent go in the order of WakeUpAdmission, as long as a lane is free and there is room under its ceiling. */
export class AdmitWakeUps {
  constructor(
    private readonly agents: AgentRepository,
    private readonly spends: AgentSpendRepository,
    private readonly wakeUps: WakeUpRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  /** Changes nothing when none that waits may go, so it can run again at any time. */
  async next(agentId: AgentId): Promise<void> {
    const waiting = (await this.nextOf(agentId))?.wakeUp;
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
          (one, at, lane) => one.admit(lane, at),
          (one, at) => this.mayGo(one, at),
        );
        return;
      case 'no':
        await this.turn(waiting, (one, at) => one.refuse('at-ceiling', at));
        return;
      case 'gone':
        return;
      case 'over':
        // Another server closed it or let it go meanwhile.
        await this.next(agentId);
        return;
      case 'not-yet':
        // The price of a run in flight brings it here again. What comes after it needs as much room at least.
        return;
    }
  }

  // The one that goes next, and the lane it takes. Null: none waits, or each has to wait for a lane or for its chat.
  private async nextOf(agentId: AgentId): Promise<NextWakeUp | null> {
    return WakeUpAdmission.nextOf(
      await this.wakeUps.waitingOf(agentId),
      await this.wakeUps.inFlightOf(agentId),
    );
  }

  // Looks at the room anew each time, also when an earlier look reserved something and the wake-up did not go then.
  private async reserve(
    agentId: AgentId,
    waiting: WakeUp,
  ): Promise<'yes' | 'not-yet' | 'no' | 'gone' | 'over'> {
    const agent = await this.agents.locked(agentId);

    if (!agent) {
      return 'gone';
    }

    if (!waiting.isCharged) {
      return this.withoutReservation(waiting, agent);
    }

    // Nobody would give back what is reserved for one that is closed: its end was heard before.
    if (!(await this.stillWaits(waiting))) {
      return 'over';
    }

    const key = waiting.id.value;
    const held = await this.spends.holding(key);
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

  // Its question can be closed while its cost is reserved. Then it is only for people, and nothing else gives that back.
  private async withoutReservation(
    waiting: WakeUp,
    agent: Agent,
  ): Promise<'yes' | 'over'> {
    const key = waiting.id.value;
    const held = await this.spends.holding(key);

    if (!held) {
      return 'yes';
    }

    await this.wakeUps.lockOf(agent.id);

    // A question can have joined it since, and another server can have let it go.
    if ((await this.wakeUps.withId(waiting.id))?.version !== waiting.version) {
      return 'over';
    }

    const now = this.clock.now();
    const freed = held.release(key, now);

    if (freed !== held) {
      await this.spends.save(
        held.month.equals(SpendingMonth.at(now))
          ? freed.weigh(agent, now)
          : freed,
      );
    }

    return 'yes';
  }

  // One that still waits reserves anew when its turn comes. The lock on the wake-ups is held.
  private async withoutOthersWaiting(
    waiting: WakeUp,
    spend: AgentSpend,
    at: Date,
  ): Promise<AgentSpend> {
    return (await this.wakeUps.waitingOf(waiting.agent.id))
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

  // Gives the one that was judged its turn, if it is still as it was then. When it changed, its room did, or another one
  // goes next, it looks again. It also does once that had its turn, as a lane may be free for the one after it.
  private async turn(
    judged: WakeUp,
    turn: (waiting: WakeUp, at: Date, lane: WakeUpLane) => WakeUp,
    stillMay: (waiting: WakeUp, at: Date) => Promise<boolean> = async () =>
      true,
  ): Promise<void> {
    const agentId = judged.agent.id;
    const looksAgain = await this.transaction.inTransaction(async () => {
      await this.wakeUps.lockOf(agentId);

      const next = await this.nextOf(agentId);

      if (!next) {
        return false;
      }

      const { wakeUp: waiting, lane } = next;

      if (!waiting.id.equals(judged.id) || waiting.version !== judged.version) {
        return true;
      }

      const now = this.clock.now();

      if (!(await stillMay(waiting, now))) {
        return true;
      }

      await this.wakeUps.save(turn(waiting, now, lane));

      return true;
    });

    if (looksAgain) {
      await this.next(agentId);
    }
  }
}
