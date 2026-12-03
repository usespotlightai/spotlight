import {
  type CanaryDto,
  canaryDtoOf,
} from '@replays/application/dto/canaries.dto';
import type { ReadCanaryQuery } from '@replays/application/queries/read-canary.query';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { UnknownCanaryError } from '@replays/domain/exceptions/unknown-canary.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadCanaryHandler implements QueryHandlerPort<
  ReadCanaryQuery,
  CanaryDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly canaries: CanaryRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
  ) {}

  async execute(query: ReadCanaryQuery): Promise<CanaryDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const canary = await this.canaries.find(CanaryId.of(query.canaryId));

      if (!canary || !access.sees(canary.station)) {
        throw new UnknownCanaryError(query.canaryId);
      }

      return canaryDtoOf(
        canary,
        await this.pullRequests.find(canary.pullRequestId),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
