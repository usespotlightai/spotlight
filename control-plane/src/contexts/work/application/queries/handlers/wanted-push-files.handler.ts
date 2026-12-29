import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import type { WantedPushFilesDto } from '@work/application/dto/push-files.dto';
import type { WantedPushFilesQuery } from '@work/application/queries/wanted-push-files.query';
import type { PushFiles } from '@work/application/services/push-files.service';

export class WantedPushFilesHandler implements QueryHandlerPort<
  WantedPushFilesQuery,
  readonly WantedPushFilesDto[]
> {
  constructor(private readonly files: PushFiles) {}

  execute(query: WantedPushFilesQuery): Promise<readonly WantedPushFilesDto[]> {
    return this.files
      .wanted(query.runId, query.runnerId, query.repo, query.updates)
      .catch(rethrowAsApplicationError);
  }
}
