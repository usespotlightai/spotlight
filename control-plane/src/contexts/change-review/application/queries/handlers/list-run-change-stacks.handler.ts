import type { ChangeStacksDto } from '@change-review/application/dto/change-stack.dto';
import type { ChangeStackReaderPort } from '@change-review/application/ports/change-stack-reader.port';
import type { ListRunChangeStacksQuery } from '@change-review/application/queries/list-run-change-stacks.query';
import { withGenerationOffers } from '@change-review/application/services/generation-offers';
import type { StackWaits } from '@change-review/application/services/stack-waits.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListRunChangeStacksHandler implements QueryHandlerPort<
  ListRunChangeStacksQuery,
  ChangeStacksDto | null
> {
  constructor(
    private readonly access: TeamWorkAccess,
    private readonly stacks: ChangeStackReaderPort,
    private readonly clock: ClockPort,
    private readonly waits: StackWaits,
  ) {}

  async execute(
    query: ListRunChangeStacksQuery,
  ): Promise<ChangeStacksDto | null> {
    try {
      const run = await this.access.run(
        query.teamId,
        query.runId,
        query.viewerId,
      );

      return run
        ? {
            stacks: await withGenerationOffers(
              await this.waits.shownWith(
                await this.stacks.ofRun(
                  run.id,
                  UserId.of(query.viewerId),
                  this.clock.now(),
                ),
              ),
              this.access,
              query,
            ),
          }
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
