import type { WakeUpOutcome } from '@agents/application/contracts/wake-up.contract';
import { WakeUpCauseMapper } from '@agents/application/mappers/wake-up-cause.mapper';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type {
  RequestedWakeUp,
  StartedWakeUp,
  WakeUpRequest,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { RunCharges } from '@agents/application/services/run-charges.service';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class AgentWakeUps implements WakeUpsPort {
  constructor(
    private readonly requests: RequestWakeUps,
    private readonly agents: AgentRepository,
    private readonly wakeUps: WakeUpRepository,
    private readonly charges: RunCharges,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  request({ agentId, place, cause }: WakeUpRequest): Promise<RequestedWakeUp> {
    return this.requests.request(
      agentId,
      WakeUpPlaceMapper.toPlace(place),
      WakeUpCause.of(cause),
    );
  }

  start(wakeUpId: string, runId: RunId): Promise<'started' | 'over'> {
    return this.transaction.inTransaction(async () => {
      const wakeUp = await this.wakeUps.withId(WakeUpId.of(wakeUpId));

      if (!wakeUp || wakeUp.isClosed) {
        return 'over';
      }

      const started = wakeUp.start(runId, this.clock.now());

      if (started !== wakeUp && wakeUp.runId) {
        await this.charges.overtake(wakeUp.id, wakeUp.runId, runId);
      }

      await this.saved(wakeUp, started);

      return 'started';
    });
  }

  async ended(runId: RunId, outcome: WakeUpOutcome): Promise<void> {
    const wakeUp = await this.wakeUps.ofRun(runId);

    if (wakeUp) {
      await this.saved(wakeUp, wakeUp.end(outcome, this.clock.now()));
    }
  }

  async cancel(wakeUpId: string): Promise<void> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(wakeUpId));

    if (wakeUp) {
      // Its place can be gone because the agent is, before ForgetAgents got to its wake-ups.
      const agent = await this.agents.withId(wakeUp.agent.id);

      await this.saved(
        wakeUp,
        wakeUp.cancel(
          agent ? 'conversation-gone' : 'agent-gone',
          this.clock.now(),
        ),
      );
    }
  }

  async tookTooLong(wakeUpId: string): Promise<boolean> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(wakeUpId));

    return wakeUp?.endedLate ?? false;
  }

  async questionClosed({
    agentId,
    key,
  }: {
    readonly agentId: AgentId;
    readonly key: string;
  }): Promise<void> {
    await this.transaction.inTransaction(async () => {
      await this.wakeUps.lockOf(agentId);

      const wakeUp = await this.wakeUps.withCause(agentId, key);

      if (wakeUp) {
        const left = wakeUp.questionClosed(key, this.clock.now());

        await this.saved(wakeUp, left);

        if (!left.isDeleted && !left.isCharged) {
          await this.charges.forgo(left.id);
        }
      }
    });
  }

  async causesFor(
    wakeUpId: string,
    runId: RunId,
  ): Promise<StartedWakeUp['causes'] | null> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(wakeUpId));
    const isFor = wakeUp?.runId
      ? wakeUp.runId.equals(runId)
      : wakeUp?.isClosed === false;

    return wakeUp && isFor
      ? wakeUp.causes.map((each) => WakeUpCauseMapper.toView(each))
      : null;
  }

  async closingOf(
    agentId: AgentId,
    key: string,
  ): Promise<Date | 'open' | null> {
    const wakeUp = await this.wakeUps.withCause(agentId, key);

    return wakeUp && (wakeUp.closedAt ?? 'open');
  }

  async ofRun(runId: RunId): Promise<StartedWakeUp | null> {
    const wakeUp = await this.wakeUps.ofRun(runId);

    return (
      wakeUp && {
        id: wakeUp.id.value,
        trust: wakeUp.place.trust,
        causes: wakeUp.causes.map((each) => WakeUpCauseMapper.toView(each)),
      }
    );
  }

  private async saved(before: WakeUp, after: WakeUp): Promise<void> {
    if (after !== before) {
      await this.wakeUps.save(after);
    }
  }
}
