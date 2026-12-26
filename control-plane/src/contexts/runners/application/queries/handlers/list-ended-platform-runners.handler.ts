import type { EndedPlatformRunnerDto } from '@runners/application/dto/ended-platform-runner.dto';
import type { EndedPlatformRunnersPort } from '@runners/application/ports/ended-platform-runners.port';
import type { ListEndedPlatformRunnersQuery } from '@runners/application/queries/list-ended-platform-runners.query';
import { mapPage, type Page } from '@shared-kernel/application/dto/page.dto';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class ListEndedPlatformRunnersHandler implements QueryHandlerPort<
  ListEndedPlatformRunnersQuery,
  Page<EndedPlatformRunnerDto>
> {
  constructor(private readonly runners: EndedPlatformRunnersPort) {}

  async execute(
    query: ListEndedPlatformRunnersQuery,
  ): Promise<Page<EndedPlatformRunnerDto>> {
    const page = await this.runners.list({
      since: query.since,
      until: query.until,
      after: query.after,
      limit: query.limit,
    });

    return mapPage(page, (each) => ({
      runnerId: each.runnerId,
      workspaceId: each.workspaceId,
      startedAt: each.startedAt.toISOString(),
      claimedAt: each.claimedAt?.toISOString() ?? null,
      endedAt: each.endedAt.toISOString(),
    }));
  }
}
