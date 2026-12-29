import type { WakeUpDto } from '@agents/application/dto/agent-activity.dto';
import { WakeUpCauseMapper } from '@agents/application/mappers/wake-up-cause.mapper';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';

export const WakeUpMapper = {
  toDto(wakeUp: WakeUp): WakeUpDto {
    return {
      id: wakeUp.id.value,
      place: WakeUpPlaceMapper.toView(wakeUp.place),
      causes: wakeUp.causes.map((each) => WakeUpCauseMapper.toView(each)),
      state: wakeUp.state,
      outcome: wakeUp.outcome,
      runId: wakeUp.runId?.value ?? null,
      requestedAt: wakeUp.requestedAt,
      closedAt: wakeUp.closedAt,
    };
  },
};
