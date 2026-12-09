import type { ReplaySetViewDto } from '@replays/application/dto/replay-set-view.dto';
import type { ReadReplaySetQuery } from '@replays/application/queries/read-replay-set.query';
import type { ReplaySetViews } from '@replays/application/services/replay-set-views.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadReplaySetHandler implements QueryHandlerPort<
  ReadReplaySetQuery,
  ReplaySetViewDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly views: ReplaySetViews,
  ) {}

  async execute(query: ReadReplaySetQuery): Promise<ReplaySetViewDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);

      return await this.views.of(
        await this.access.setOfStationOn(access, query.stationId),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
