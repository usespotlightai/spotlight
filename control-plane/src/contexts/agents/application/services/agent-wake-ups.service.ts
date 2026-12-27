import type { WakeUpOutcome } from '@agents/application/contracts/wake-up.contract';
import { WakeUpCauseMapper } from '@agents/application/mappers/wake-up-cause.mapper';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type {
  StartedWakeUp,
  WakeUpRequest,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpNotAdmittedError } from '@agents/domain/exceptions/wake-up-not-admitted.error';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class AgentWakeUps implements WakeUpsPort {
  constructor(
    private readonly requests: RequestWakeUps,
    private readonly wakeUps: WakeUpRepository,
    private readonly clock: ClockPort,
  ) {}

  request({
    agentId,
    place,
    cause,
  }: WakeUpRequest): Promise<'waiting' | 'refused'> {
    return this.requests.request(
      agentId,
      WakeUpPlaceMapper.toPlace(place),
      WakeUpCause.of(cause),
    );
  }

  async start(wakeUpId: string, runId: RunId): Promise<void> {
    const wakeUp = await this.wakeUps.withId(WakeUpId.of(wakeUpId));

    if (!wakeUp) {
      throw new WakeUpNotAdmittedError('gone');
    }

    await this.saved(wakeUp, wakeUp.start(runId, this.clock.now()));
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
      await this.saved(wakeUp, wakeUp.cancel(this.clock.now()));
    }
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
