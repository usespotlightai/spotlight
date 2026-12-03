import {
  type CanaryDto,
  canaryDtoOf,
} from '@replays/application/dto/canaries.dto';
import type { ListCanariesQuery } from '@replays/application/queries/list-canaries.query';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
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
    private readonly pullRequests: ConfigPullRequestRepository,
  ) {}

  async execute(query: ListCanariesQuery): Promise<CanaryDto[]> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);

      const seen = (await this.canaries.ofTeam(access.teamId, LISTED)).filter(
        (each) => access.sees(each.station),
      );
      const pullRequests = new Map(
        (
          await this.pullRequests.findMany(
            seen.map((canary) => canary.pullRequestId),
          )
        ).map((pullRequest) => [pullRequest.id.value, pullRequest]),
      );

      return seen.map((canary) =>
        canaryDtoOf(
          canary,
          pullRequests.get(canary.pullRequestId.value) ?? null,
        ),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
