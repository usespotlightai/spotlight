import {
  type CanaryDto,
  canaryDtoOf,
} from '@replays/application/dto/canaries.dto';
import type { ListCanariesQuery } from '@replays/application/queries/list-canaries.query';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const LISTED = 50;

export class ListCanariesHandler implements QueryHandlerPort<
  ListCanariesQuery,
  CanaryDto[]
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly canaries: CanaryRepository,
  ) {}

  async execute(query: ListCanariesQuery): Promise<CanaryDto[]> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);

      return (await this.canaries.ofTeam(access.teamId, LISTED))
        .filter((each) => access.sees(each.station))
        .map(canaryDtoOf);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
