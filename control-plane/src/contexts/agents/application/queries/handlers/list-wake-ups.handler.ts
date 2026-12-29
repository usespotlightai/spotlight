import type { WakeUpDto } from '@agents/application/dto/agent-activity.dto';
import { WakeUpMapper } from '@agents/application/mappers/wake-up.mapper';
import type { ListWakeUpsQuery } from '@agents/application/queries/list-wake-ups.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const MOST_LISTED = 100;

export class ListWakeUpsHandler implements QueryHandlerPort<
  ListWakeUpsQuery,
  readonly WakeUpDto[] | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly wakeUps: WakeUpRepository,
  ) {}

  async execute(query: ListWakeUpsQuery): Promise<readonly WakeUpDto[] | null> {
    try {
      const seen = await this.agents.of(query.agentId, query.viewerId);

      return (
        seen &&
        (
          await this.wakeUps.recentOf(
            seen.agent.id,
            UserId.of(query.viewerId),
            MOST_LISTED,
          )
        ).map((each) => WakeUpMapper.toDto(each))
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
