import type { RequestedWakeUp } from '@agents/application/ports/wake-ups.port';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { WakeUpAdmission } from '@agents/domain/services/wake-up-admission';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Lets something wake an agent: it joins the wake-up that waits in the same queue, or becomes a new one. */
export class RequestWakeUps {
  constructor(
    private readonly agents: AgentRepository,
    private readonly ceiling: AgentCeiling,
    private readonly wakeUps: WakeUpRepository,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async request(
    agentId: AgentId,
    place: WakeUpPlace,
    cause: WakeUpCause,
  ): Promise<RequestedWakeUp> {
    const earlier = await this.wakeUps.withCause(agentId, cause.key);

    if (earlier) {
      return earlier.state === 'refused' ? { refused: null } : 'waiting';
    }

    const agent = await this.agents.withId(agentId);

    if (!agent) {
      return { refused: 'gone' };
    }

    const stopping = cause.isOwnWork
      ? await this.ceiling.resting(agent)
      : await this.ceiling.stopping(agent);

    if (WakeUpAdmission.turnsAway(stopping, cause)) {
      return { refused: stopping };
    }

    return this.transaction.inTransaction(async () => {
      if (!(await this.agents.locked(agentId))) {
        return { refused: 'gone' };
      }

      await this.wakeUps.lockOf(agentId);

      if (await this.wakeUps.withCause(agentId, cause.key)) {
        return 'waiting';
      }

      const waiting = await this.wakeUps.waitingIn(
        agentId,
        WakeUp.queueFor(place, cause),
      );

      await this.wakeUps.save(
        waiting?.join(cause, this.clock.now()) ??
          WakeUp.request({
            id: WakeUpId.of(this.ids.generate()),
            agent: {
              id: agent.id,
              workspaceId: agent.workspaceId,
              teamId: agent.teamId,
            },
            place,
            cause,
            at: this.clock.now(),
          }),
      );

      return 'waiting';
    });
  }
}
