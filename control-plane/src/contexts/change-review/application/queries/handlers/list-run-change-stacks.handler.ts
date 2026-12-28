import type { ChangeStacksDto } from '@change-review/application/dto/change-stack.dto';
import type { ChangeStackReaderPort } from '@change-review/application/ports/change-stack-reader.port';
import type { ListRunChangeStacksQuery } from '@change-review/application/queries/list-run-change-stacks.query';
import { withGenerationOffers } from '@change-review/application/services/generation-offers';
import { withHarnessHoldWaits } from '@change-review/application/services/hold-waits';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import type { HeldHarnessesPort } from '@runs/application/ports/held-harnesses.port';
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
    private readonly limits: HeldHarnessesPort,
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
              await withHarnessHoldWaits(
                await this.stacks.ofRun(
                  run.id,
                  UserId.of(query.viewerId),
                  this.clock.now(),
                ),
                this.limits,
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
