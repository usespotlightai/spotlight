import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import type { ChangeStackReaderPort } from '@change-review/application/ports/change-stack-reader.port';
import type { ReadChangeStackQuery } from '@change-review/application/queries/read-change-stack.query';
import { withGenerationOffers } from '@change-review/application/services/generation-offers';
import { withHarnessHoldWaits } from '@change-review/application/services/hold-waits';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { HeldHarnessesPort } from '@runs/application/ports/held-harnesses.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadChangeStackHandler implements QueryHandlerPort<
  ReadChangeStackQuery,
  ChangeStackDto | null
> {
  constructor(
    private readonly access: TeamWorkAccess,
    private readonly stacks: ChangeStackReaderPort,
    private readonly clock: ClockPort,
    private readonly limits: HeldHarnessesPort,
  ) {}

  async execute(query: ReadChangeStackQuery): Promise<ChangeStackDto | null> {
    try {
      const stackId = ChangeStackId.of(query.stackId);
      const visibility = await this.stacks.visibilityOf(stackId);

      if (
        !visibility ||
        !(await this.access.seesStack(query.teamId, visibility, query.viewerId))
      ) {
        return null;
      }

      const stack = await this.stacks.ofId(
        stackId,
        UserId.of(query.viewerId),
        this.clock.now(),
      );

      return (
        firstOf(
          await withGenerationOffers(
            await withHarnessHoldWaits(stack ? [stack] : [], this.limits),
            this.access,
            query,
          ),
        ) ?? null
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
